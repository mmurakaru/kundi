import { type AgentLoopResult, runAgentLoop } from "./agent-loop.ts";
import type { AgentOperationSpan, TracedAgentLoopOptions } from "./agent-loop-tracing.types.ts";

const SPAN_ID_BYTES = 8;

function createSpanId(): string {
  const bytes = new Uint8Array(SPAN_ID_BYTES);

  do {
    crypto.getRandomValues(bytes);
  } while (bytes.every((byte) => byte === 0));

  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function runTracedAgentLoop(
  options: TracedAgentLoopOptions,
): Promise<AgentLoopResult> {
  const { sessionLog, publishTrace, ...loopOptions } = options;
  const traceId = crypto.randomUUID().replaceAll("-", "");
  const rootSpanId = createSpanId();
  const operationSpans: AgentOperationSpan[] = [];
  let startedAt = Date.now();
  let finishedAt: number | undefined;

  const finishTrace = (result: AgentLoopResult) => {
    return publishTrace({
      traceId,
      sessionId: sessionLog.sessionId,
      result,
      spans: [
        {
          traceId,
          spanId: rootSpanId,
          operation: { kind: "agent" },
          startedAt,
          finishedAt: finishedAt ?? Date.now(),
          result: result.kind,
        },
        ...operationSpans,
      ],
    });
  };

  let loopResult: AgentLoopResult;

  try {
    await sessionLog.append({ kind: "trace_started", traceId });
    loopResult = await runAgentLoop({
      ...loopOptions,
      sessionLog: {
        sessionId: sessionLog.sessionId,
        readMessages: () => sessionLog.readMessages(),
        append: (event) => sessionLog.append({ ...event, traceId }),
      },
      onEvent(event) {
        switch (event.kind) {
          case "run_started":
            startedAt = event.startedAt;
            break;
          case "operation_finished":
            operationSpans.push({
              traceId,
              spanId: createSpanId(),
              parentSpanId: rootSpanId,
              ...event.record,
            });
            break;
          case "run_finished":
            finishedAt = event.finishedAt;
            break;
        }
      },
    });
    await sessionLog.append({
      kind: "trace_finished",
      traceId,
      result: loopResult,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    try {
      await finishTrace({ kind: "failed", message });
    } catch (publicationError) {
      throw new AggregateError([error, publicationError], message, { cause: publicationError });
    }

    throw error;
  }

  await finishTrace(loopResult);

  return loopResult;
}
