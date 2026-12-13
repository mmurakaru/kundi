import { runAgentLoop } from "@kundi/agent";
import { createToolRegistry } from "@kundi/tools";
import { z } from "zod";
import { mockCommandHelp, mockCommandUsage, mockHelp } from "./help.ts";
import type {
  MockCommandOptions,
  MockScenario,
  MockStep,
  MockTranscriptMessage,
} from "./mock.types.ts";

const MOCK_MODEL_CALL_LIMIT = 4;

const optionValue = z.string().regex(/\S/);
const searchResult = z.object({ matches: z.array(z.object({ path: z.string() })) });
const readResult = z.union([
  z.object({ path: z.string(), content: z.string(), truncated: z.boolean() }),
  z.object({ path: z.string(), entries: z.array(z.string()), truncated: z.boolean() }),
]);
const globResult = z.object({
  paths: z.array(z.string()),
  truncated: z.boolean(),
});

const mockScenarios = new Map<string, MockScenario>([
  ["read", { start: mockRead, input: "path", description: "Read a file or list a directory" }],
  [
    "search",
    {
      start: mockSearch,
      input: "text",
      description: "Search for literal text and read the first matching file",
      options: {
        glob: {
          type: "string",
          input: "pattern",
          description: "search only files matching PATTERN (excludes --path)",
          valueDescription: "a file pattern",
        },
        path: {
          type: "string",
          input: "path",
          description: "search the file or directory at PATH (excludes --glob)",
          valueDescription: "a file or directory path",
        },
      },
    },
  ],
  [
    "glob",
    { start: mockGlob, input: "pattern", description: "List file paths matching a pattern" },
  ],
]);

export const mockOptions = Object.fromEntries(
  Array.from(mockScenarios.values()).flatMap(({ options }) => Object.entries(options ?? {})),
);

export function parseMockOptions(
  scenario: string | undefined,
  values: Readonly<Record<string, string | boolean | undefined>>,
) {
  const selected = new Map<string, string>();

  for (const [name, option] of Object.entries(mockOptions)) {
    const value = values[name];

    if (value === undefined) continue;

    if (!scenario || !mockScenarios.get(scenario)?.options?.[name]) {
      const commands = Array.from(mockScenarios)
        .filter(([, command]) => command.options?.[name])
        .map(([command]) => `mock ${command}`);

      throw new Error(`--${name} requires ${commands.join(" or ")}.`);
    }

    const parsed = optionValue.safeParse(value);

    if (!parsed.success) throw new Error(`--${name} requires ${option.valueDescription}.`);

    selected.set(name, parsed.data);
  }

  return selected;
}

function mockRead(path: string): MockStep {
  return {
    call: { identifier: "mock-read", name: "read", arguments: { path } },
    failureMessage: "The read tool could not read the requested path.",
    respond(result) {
      const output = readResult.parse(result);
      const summary =
        "content" in output
          ? `Read ${output.path} (${Buffer.byteLength(output.content)} bytes`
          : `Listed ${output.path} (${output.entries.length} entries`;

      return { text: `${summary}${output.truncated ? ", truncated" : ""}).` };
    },
  };
}

function mockGrep(pattern: string, scope?: { path: string } | { paths: string[] }): MockStep {
  return {
    call: {
      identifier: "mock-search",
      name: "grep",
      arguments: { pattern, ...scope },
    },
    failureMessage: "The search tool could not complete the search.",
    respond(result) {
      const [match] = searchResult.parse(result).matches;

      return match ? mockRead(match.path) : { text: "No matches in the scanned files." };
    },
  };
}

function mockGlob(pattern: string): MockStep {
  return {
    call: { identifier: "mock-glob", name: "glob", arguments: { pattern } },
    failureMessage: "The glob tool could not find files.",
    respond(result) {
      const { paths, truncated } = globResult.parse(result);
      const noun = paths.length === 1 ? "file" : "files";

      return { text: `Found ${paths.length} matching ${noun}${truncated ? " (truncated)" : ""}.` };
    },
  };
}

function mockSearch(text: string, options: ReadonlyMap<string, string>): MockStep {
  const glob = options.get("glob");
  const path = options.get("path");

  if (path !== undefined) {
    if (glob !== undefined) throw new Error("Use either --glob or --path.");

    return mockGrep(text, { path });
  }

  if (glob === undefined) return mockGrep(text);

  return {
    ...mockGlob(glob),
    respond(result) {
      const { paths, truncated } = globResult.parse(result);

      if (truncated) return { text: "File list truncated. Use a narrower glob." };

      if (paths.length === 0) return { text: "No matching files." };

      return mockGrep(text, { paths });
    },
  };
}

export async function runMockCommand(
  commandArguments: readonly string[],
  options: MockCommandOptions,
  signal: AbortSignal,
) {
  const [scenario, prompt, ...extra] = commandArguments;

  if (options.last) throw new Error("--last requires the resume command.");

  if (options.provider !== undefined || options.model !== undefined) {
    throw new Error("Use kundi mock without --provider or --model.");
  }

  if (scenario === undefined) return { output: mockHelp(mockScenarios) };

  const command = mockScenarios.get(scenario);

  if (!command) throw new Error("Usage: kundi mock [command] [options]");

  if (options.help) return { output: mockCommandHelp(scenario, command) };

  if (!prompt?.trim() || extra.length > 0) {
    throw new Error(`Usage: ${mockCommandUsage(scenario, command)}`);
  }

  let step = command.start(prompt, options.scenarioOptions);
  const tools = await createToolRegistry(process.cwd());
  const transcriptMessages: MockTranscriptMessage[] = [];
  const result = await runAgentLoop({
    prompt,
    signal,
    maximumModelCalls: MOCK_MODEL_CALL_LIMIT,
    sessionLog: {
      sessionIdentifier: "mock",
      async readMessages() {
        return transcriptMessages;
      },
      async append(event) {
        if (event.kind === "message_added") transcriptMessages.push(event.message);
      },
    },
    model: {
      async streamResponse({ messages }) {
        const latest = messages.at(-1);

        if (latest?.role === "tool") {
          if (latest.callIdentifier !== step.call.identifier) {
            throw new Error("Mock model received an unexpected tool result.");
          }

          const next =
            latest.result.kind === "success"
              ? step.respond(latest.result.output)
              : { text: step.failureMessage };

          if ("text" in next) return { kind: "completed", text: next.text };

          step = next;
        }

        return { kind: "tool_calls", text: "", calls: [step.call] };
      },
    },
    tools,
    onText() {},
  });

  if (options.json) {
    return { output: `${JSON.stringify({ messages: transcriptMessages, result })}\n`, result };
  }

  const toolRequests = new Map<string, string>();
  const rows: string[] = [];

  for (const message of transcriptMessages) {
    switch (message.role) {
      case "user":
        rows.push(`Prompt: ${JSON.stringify(message.text)}`);
        break;
      case "assistant":
        if (message.text) rows.push(`Answer: ${message.text}`);

        for (const call of message.toolCalls) {
          toolRequests.set(call.identifier, `${call.name} ${JSON.stringify(call.arguments)}`);
        }
        break;
      case "tool": {
        const request = toolRequests.get(message.callIdentifier);
        const toolResult = message.result;
        const outcome =
          toolResult.kind === "success"
            ? JSON.stringify(toolResult.output)
            : `${toolResult.kind}: ${toolResult.message}`;

        rows.push(`Tool: ${request ?? message.callIdentifier} → ${outcome}`);
        break;
      }
    }
  }

  rows.push(`Stop: ${result.kind}`);

  return { output: `${rows.join("\n")}\n`, result };
}
