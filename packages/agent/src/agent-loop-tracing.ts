import { randomInt } from "node:crypto";
import { type AgentLoopResult, runAgentLoop } from "./agent-loop.ts";
import type { AgentOperationSpan, TracedAgentLoopOptions } from "./agent-loop-tracing.types.ts";

const UINT32_RANGE = 2 ** 32;
const spanIdBuffer = Buffer.alloc(8);

function createSpanId(): string {
  do {
    spanIdBuffer.writeUInt32BE(randomInt(UINT32_RANGE), 0);
    spanIdBuffer.writeUInt32BE(randomInt(UINT32_RANGE), 4);
  } while (spanIdBuffer.readBigUInt64BE() === 0n);

  return spanIdBuffer.toString("hex");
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
