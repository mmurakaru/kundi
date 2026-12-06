import type {
  AgentLoopOptions,
  AgentLoopOutcome,
  AgentMessage,
  AgentOperation,
  AgentSessionEvent,
  AgentToolCall,
  AgentToolResult,
} from "./agent-loop.types.ts";

export type {
  AgentLoopEvent,
  AgentLoopOptions,
  AgentLoopOutcome,
  SessionLog,
} from "./agent-loop.types.ts";

export async function runAgentLoop(options: AgentLoopOptions): Promise<AgentLoopOutcome> {
  const { maximumModelCalls, onEvent } = options;

  if (!Number.isSafeInteger(maximumModelCalls) || maximumModelCalls < 1) {
    throw new RangeError("Agent loop maximum model calls must be a positive safe integer");
  }

  onEvent?.({ kind: "run_started", startedAt: Date.now() });
  let outcome: AgentLoopOutcome = {
    kind: "failed",
    message: "Agent loop could not finish",
  };

  try {
    outcome = await executeAgentLoop(options);

    return outcome;
  } catch (error) {
    outcome = {
      kind: "failed",
      message: error instanceof Error ? error.message : String(error),
    };
    throw error;
  } finally {
    onEvent?.({ kind: "run_finished", finishedAt: Date.now(), outcome });
  }
}

async function executeAgentLoop(options: AgentLoopOptions): Promise<AgentLoopOutcome> {
  const { sessionLog, model, tools, prompt, signal, onText, maximumModelCalls } = options;
  let outcome: AgentLoopOutcome = {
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
        outcome = { kind: "limit_reached", limit: "model_output" };
        break;
      }

      if (toolCalls.length === 0) {
        outcome = { kind: "completed" };
        break;
      }

      if (modelCall === maximumModelCalls) break;

      for (const call of toolCalls) {
        signal.throwIfAborted();
        await appendEvent({
          kind: "tool_started",
          callIdentifier: call.identifier,
        });
        let result: AgentToolResult;

        try {
          const output = await recordAgentOperation(
            options,
            { kind: "tool", name: call.name, callIdentifier: call.identifier },
            async () => {
              signal.throwIfAborted();

              return tools.run(call, signal);
            },
          );

          result = { kind: "success", output };
        } catch (error) {
          result = {
            kind: "error",
            message: error instanceof Error ? error.message : String(error),
          };
        }
        await appendMessage({
          role: "tool",
          callIdentifier: call.identifier,
          result,
        });
        settledToolCalls++;
        signal.throwIfAborted();
      }
    }
  } catch (error) {
    if (sessionLogWriteFailed) throw error;

    outcome = signal.aborted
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
        callIdentifier: call.identifier,
        result: {
          kind: "skipped",
          message: `Agent loop stopped before dispatch (${outcome.kind})`,
        },
      },
    });
  }

  return outcome;
}

async function recordAgentOperation<Result>(
  options: AgentLoopOptions,
  operation: AgentOperation,
  run: () => Promise<Result>,
): Promise<Result> {
  const { onEvent, signal } = options;

  if (!onEvent) return run();

  const startedAt = Date.now();
  let outcome: "completed" | "cancelled" | "failed" = "completed";

  try {
    return await run();
  } catch (error) {
    outcome = signal.aborted ? "cancelled" : "failed";
    throw error;
  } finally {
    onEvent({
      kind: "operation_finished",
      record: { operation, startedAt, finishedAt: Date.now(), outcome },
    });
  }
}
