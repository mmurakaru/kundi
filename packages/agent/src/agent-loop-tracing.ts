import { type AgentLoopResult, runAgentLoop } from "./agent-loop.ts";
import type { AgentOperationRecord } from "./agent-loop.types.ts";
import type { TracedAgentLoopOptions } from "./agent-loop-tracing.types.ts";

export async function runTracedAgentLoop(
  options: TracedAgentLoopOptions,
): Promise<AgentLoopResult> {
  const { sessionLog, publishTrace, ...loopOptions } = options;
  const traceIdentifier = crypto.randomUUID().replaceAll("-", "");
  const spans: AgentOperationRecord[] = [];
  let startedAt = Date.now();
  let finishedAt: number | undefined;
  let loopResult: AgentLoopResult = {
    kind: "failed",
    message: "Agent loop could not finish",
  };

  try {
    await sessionLog.append({ kind: "trace_started", traceIdentifier });
    loopResult = await runAgentLoop({
      ...loopOptions,
      sessionLog: {
        sessionIdentifier: sessionLog.sessionIdentifier,
        readMessages: () => sessionLog.readMessages(),
        append: (event) => sessionLog.append({ ...event, traceIdentifier }),
      },
      onEvent(event) {
        switch (event.kind) {
          case "run_started":
            startedAt = event.startedAt;
            break;
          case "operation_finished":
            spans.push(event.record);
            break;
          case "run_finished":
            finishedAt = event.finishedAt;
            break;
        }
      },
    });
    await sessionLog.append({
      kind: "trace_finished",
      traceIdentifier,
      result: loopResult,
    });

    return loopResult;
  } catch (error) {
    loopResult = {
      kind: "failed",
      message: error instanceof Error ? error.message : String(error),
    };
    throw error;
  } finally {
    publishTrace({
      traceIdentifier,
      sessionIdentifier: sessionLog.sessionIdentifier,
      startedAt,
      finishedAt: finishedAt ?? Date.now(),
      result: loopResult,
      spans,
    });
  }
}
