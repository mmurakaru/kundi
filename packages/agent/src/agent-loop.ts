import type {
  AgentLoopOptions,
  AgentLoopResult,
  AgentMessage,
  AgentModelResponse,
  AgentOperation,
  AgentSessionEvent,
  AgentToolCall,
  AgentToolResult,
  ModelErrorDetails,
  ModelUsage,
} from "./agent-loop.types.ts";

export type {
  AgentLoopEvent,
  AgentMessage,
  AgentLoopOptions,
  AgentLoopResult,
  AgentModelFailure,
  AgentToolCall,
  SessionLog,
} from "./agent-loop.types.ts";

export async function runAgentLoop(options: AgentLoopOptions): Promise<AgentLoopResult> {
  const { maximumModelCalls, onEvent } = options;

  if (
    maximumModelCalls !== undefined &&
    maximumModelCalls !== Infinity &&
    (!Number.isSafeInteger(maximumModelCalls) || maximumModelCalls < 1)
  ) {
    throw new RangeError(
      "Agent loop maximum model calls must be a positive safe integer or Infinity",
    );
  }

  onEvent?.({ kind: "run_started", startedAt: Date.now() });

  const emitRunFinished = (result: AgentLoopResult) => {
    onEvent?.({ kind: "run_finished", finishedAt: Date.now(), result });
  };

  let loopResult: AgentLoopResult;

  try {
    loopResult = await executeAgentLoop(options);
  } catch (error) {
    emitRunFinished({
      kind: "failed",
      message: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }

  emitRunFinished(loopResult);

  return loopResult;
}

async function executeAgentLoop(options: AgentLoopOptions): Promise<AgentLoopResult> {
  const {
    sessionLog,
    model,
    tools,
    prompt,
    signal,
    onText,
    maximumModelCalls = Infinity,
  } = options;

  let loopResult: AgentLoopResult = {
    kind: "limit_reached",
    limit: "model_calls",
  };
  let pendingToolCalls: readonly AgentToolCall[] = [];
  let settledToolCalls = 0;
  let sessionLogWriteFailed = false;

  const appendEvent = async (event: AgentSessionEvent) => {
    try {
      await sessionLog.append(event);
    } catch (error) {
      sessionLogWriteFailed = true;
      throw error;
    }
  };

  try {
    signal.throwIfAborted();
    const messages = [...(await sessionLog.readMessages())];

    const appendMessage = async (message: AgentMessage) => {
      await appendEvent({ kind: "message_added", message });
      messages.push(message);
    };

    signal.throwIfAborted();
    await appendMessage({ role: "user", text: prompt });

    for (let modelCall = 1; modelCall <= maximumModelCalls; modelCall++) {
      signal.throwIfAborted();

      const response = await recordAgentOperation(options, { kind: "model" }, () =>
        model.streamResponse({ messages: [...messages], signal, onText }),
      );

      if (response.kind === "failed") {
        loopResult = signal.aborted
          ? { kind: "cancelled" }
          : { kind: "failed", message: response.message };
        break;
      }

      const toolCalls = response.kind === "tool_calls" ? response.calls : [];

      await appendMessage({
        role: "assistant",
        text: response.text,
        toolCalls,
      });

      pendingToolCalls = toolCalls;
      settledToolCalls = 0;

      signal.throwIfAborted();

      if (response.kind === "output_limit") {
        loopResult = { kind: "limit_reached", limit: "model_output" };
        break;
      }

      if (toolCalls.length === 0) {
        loopResult = { kind: "completed" };
        break;
      }

      if (modelCall === maximumModelCalls) break;

      for (const call of toolCalls) {
        signal.throwIfAborted();

        await appendEvent({
          kind: "tool_started",
          callId: call.id,
        });

        let result: AgentToolResult;

        try {
          result = await recordAgentOperation(
            options,
            { kind: "tool", name: call.name, callId: call.id },
            async () => {
              signal.throwIfAborted();

              return { kind: "success", output: await tools.run(call, signal) };
            },
          );
        } catch (error) {
          result = {
            kind: "error",
            message: error instanceof Error ? error.message : String(error),
          };
        }

        await appendMessage({
          role: "tool",
          callId: call.id,
          result,
        });

        settledToolCalls++;
        signal.throwIfAborted();
      }
    }
  } catch (error) {
    if (sessionLogWriteFailed) throw error;

    loopResult = signal.aborted
      ? { kind: "cancelled" }
      : {
          kind: "failed",
          message: error instanceof Error ? error.message : String(error),
        };
  }

  for (const call of pendingToolCalls.slice(settledToolCalls)) {
    await appendEvent({
      kind: "message_added",
      message: {
        role: "tool",
        callId: call.id,
        result: {
          kind: "skipped",
          message: `Agent loop stopped before dispatch (${loopResult.kind})`,
        },
      },
    });
  }

  return loopResult;
}

async function recordAgentOperation<Result extends AgentModelResponse | AgentToolResult>(
  options: AgentLoopOptions,
  operation: AgentOperation,
  run: () => Promise<Result>,
): Promise<Result> {
  const { onEvent, signal } = options;

  if (!onEvent) return run();

  const startedAt = Date.now();
  let usage: ModelUsage | undefined;
  let errorDetails: ModelErrorDetails | undefined;
  let status: "completed" | "cancelled" | "failed" = "completed";

  try {
    const result = await run();

    if ("usage" in result) usage = result.usage;

    if (result.kind === "failed") {
      status = signal.aborted ? "cancelled" : "failed";

      if (status === "failed") errorDetails = result.error;
    }

    return result;
  } catch (error) {
    status = signal.aborted ? "cancelled" : "failed";

    throw error;
  } finally {
    onEvent({
      kind: "operation_finished",
      record: {
        operation,
        startedAt,
        finishedAt: Date.now(),
        result: status,
        ...(usage && { usage }),
        ...(errorDetails && { error: errorDetails }),
      },
    });
  }
}
