import { runAgentLoop } from "@kundi/agent";
import { createToolRegistry } from "@kundi/tools";
import { z } from "zod";
import { HELP_TEXT } from "./help.ts";
import type {
  MockCommandOptions,
  MockHandler,
  MockModelResponse,
  MockTranscriptMessage,
} from "./mock.types.ts";

const MOCK_MODEL_CALL_LIMIT = 3;

const searchResult = z.object({ matches: z.array(z.object({ path: z.string() })) });
const readResult = z.union([
  z.object({ path: z.string(), content: z.string(), truncated: z.boolean() }),
  z.object({ path: z.string(), entries: z.array(z.string()), truncated: z.boolean() }),
]);
const globResult = z.object({
  paths: z.array(z.string()),
  truncated: z.boolean(),
});

const mockGlob: MockHandler = {
  identifier: "mock-glob",
  failureMessage: "The glob tool could not find files.",
  request(pattern) {
    return { name: "glob", arguments: { pattern } };
  },
  respond(result) {
    const { paths, truncated } = globResult.parse(result);
    const noun = paths.length === 1 ? "file" : "files";

    return {
      kind: "completed",
      text: `Found ${paths.length} matching ${noun}${truncated ? " (truncated)" : ""}.`,
    };
  },
};

const mockRead: MockHandler = {
  identifier: "mock-read",
  failureMessage: "The read tool could not read the requested path.",
  request(path) {
    return { name: "read", arguments: { path } };
  },
  respond(result) {
    const output = readResult.parse(result);
    const summary =
      "content" in output
        ? `Read ${output.path} (${Buffer.byteLength(output.content)} bytes`
        : `Listed ${output.path} (${output.entries.length} entries`;

    return { kind: "completed", text: `${summary}${output.truncated ? ", truncated" : ""}).` };
  },
};

const mockSearch: MockHandler = {
  identifier: "mock-search",
  failureMessage: "The search tool could not complete the search.",
  request(pattern) {
    return { name: "grep", arguments: { pattern } };
  },
  respond(result) {
    const [match] = searchResult.parse(result).matches;

    if (!match) return { kind: "completed", text: "No matches in the scanned files." };

    return requestMockTool(mockRead, match.path);
  },
};

const mockHandlers = new Map<string, MockHandler>([
  ["read", mockRead],
  ["search", mockSearch],
  ["glob", mockGlob],
]);

const handlersByCall = new Map(
  [...mockHandlers.values()].map((handler) => [handler.identifier, handler]),
);

export async function runMockCommand(
  positionals: readonly string[],
  options: MockCommandOptions,
  signal: AbortSignal,
) {
  if (options.help) return { output: HELP_TEXT };

  if (options.provider !== undefined || options.model !== undefined) {
    throw new Error("Use --mock without --provider or --model.");
  }

  const [prompt, ...extra] = positionals;

  if (prompt === undefined || extra.length > 0) {
    throw new Error('Pass one quoted prompt to --mock, such as "read package.json".');
  }

  const [, action, target] = /^(\S+)\s+(\S.*)$/s.exec(prompt.trim()) ?? [];
  const handler = action && mockHandlers.get(action);

  if (!handler || target === undefined) {
    throw new Error('The mock model expects "read <path>", "search <text>" or "glob <pattern>".');
  }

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

        if (latest?.role === "user") return requestMockTool(handler, target);

        if (latest?.role !== "tool") {
          throw new Error("Mock model expected a tool result.");
        }

        const responder = handlersByCall.get(latest.callIdentifier);

        if (!responder) throw new Error("Mock model received an unknown tool result.");

        if (latest.result.kind !== "success") {
          return { kind: "completed", text: responder.failureMessage };
        }

        return responder.respond(latest.result.output);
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

function requestMockTool(handler: MockHandler, target: string): MockModelResponse {
  const call = { identifier: handler.identifier, ...handler.request(target) };

  return { kind: "tool_calls", text: "", calls: [call] };
}
