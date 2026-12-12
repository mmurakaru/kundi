import { runAgentLoop, type AgentLoopOptions, type SessionLog } from "@kundi/agent";
import { createToolRegistry } from "@kundi/tools";
import { z } from "zod";
import { HELP_TEXT } from "./help.ts";

const MOCK_MODEL_CALL_LIMIT = 3;
const SEARCH_CALL_IDENTIFIER = "mock-search";
const READ_CALL_IDENTIFIER = "mock-read";
const searchResult = z.object({ matches: z.array(z.object({ path: z.string() })) });
const readResult = z.union([
  z.object({ path: z.string(), content: z.string(), truncated: z.boolean() }),
  z.object({ path: z.string(), entries: z.array(z.string()), truncated: z.boolean() }),
]);

type MockTranscriptMessage = Awaited<ReturnType<SessionLog["readMessages"]>>[number];

function requestMockTool(call: Parameters<AgentLoopOptions["tools"]["run"]>[0]) {
  return { kind: "tool_calls", text: "", calls: [call] } as const;
}

export async function runMockCommand(
  positionals: readonly string[],
  options: {
    readonly help?: boolean | undefined;
    readonly json?: boolean | undefined;
    readonly model?: string | undefined;
    readonly provider?: string | undefined;
  },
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

  const [, action, target] = /^(read|search)\s+(\S.*)$/s.exec(prompt.trim()) ?? [];

  if (target === undefined) {
    throw new Error('The mock model expects "read <path>" or "search <text>".');
  }

  const firstCall =
    action === "search"
      ? { identifier: SEARCH_CALL_IDENTIFIER, name: "grep", arguments: { pattern: target } }
      : { identifier: READ_CALL_IDENTIFIER, name: "read", arguments: { path: target } };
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

        if (latest?.role === "user") return requestMockTool(firstCall);

        if (latest?.role !== "tool") {
          throw new Error("Mock model expected a tool result.");
        }

        if (latest.result.kind !== "success") {
          return {
            kind: "completed",
            text:
              latest.callIdentifier === SEARCH_CALL_IDENTIFIER
                ? "The search tool could not complete the search."
                : "The read tool could not read the requested path.",
          };
        }

        if (latest.callIdentifier === SEARCH_CALL_IDENTIFIER) {
          const [match] = searchResult.parse(latest.result.output).matches;

          if (!match) return { kind: "completed", text: "No matches in the scanned files." };

          return requestMockTool({
            identifier: READ_CALL_IDENTIFIER,
            name: "read",
            arguments: { path: match.path },
          });
        }

        const output = readResult.parse(latest.result.output);
        const summary =
          "content" in output
            ? `Read ${output.path} (${Buffer.byteLength(output.content)} bytes`
            : `Listed ${output.path} (${output.entries.length} entries`;

        return { kind: "completed", text: `${summary}${output.truncated ? ", truncated" : ""}).` };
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
