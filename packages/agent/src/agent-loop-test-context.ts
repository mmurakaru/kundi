import { vi } from "vitest";

import type { AgentLoopOptions } from "./agent-loop.ts";
import type { AgentSessionEvent } from "./agent-loop.types.ts";

export function createAgentLoopTestContext() {
  const sessionEvents: AgentSessionEvent[] = [];
  const streamResponse = vi
    .fn<AgentLoopOptions["model"]["streamResponse"]>()
    .mockResolvedValue({ kind: "completed", text: "Done" });
  const runTool = vi.fn<AgentLoopOptions["tools"]["run"]>().mockResolvedValue(null);
  const options = {
    prompt: "Update the notes",
    maximumModelCalls: 2,
    signal: new AbortController().signal,
    sessionLog: {
      sessionIdentifier: "session",
      async readMessages() {
        return [];
      },
      async append(event) {
        sessionEvents.push(event);
      },
    },
    model: { streamResponse },
    tools: { run: runTool },
    onText() {},
  } satisfies AgentLoopOptions;

  return { sessionEvents, options, streamResponse, runTool };
}

export function pauseAgentLoopTestOperation<Result>() {
  const started = Promise.withResolvers<void>();
  const result = Promise.withResolvers<Result>();

  return {
    started: started.promise,
    finish: result.resolve,
    run() {
      started.resolve();

      return result.promise;
    },
  };
}
