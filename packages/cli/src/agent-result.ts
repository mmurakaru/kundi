import type { AgentLoopResult } from "@kundi/agent";

export function throwIfAgentRunStopped(loopResult: AgentLoopResult, signal: AbortSignal): void {
  if (loopResult.kind === "failed") throw new Error(loopResult.message);

  if (loopResult.kind === "limit_reached") {
    throw new Error(
      loopResult.limit === "model_calls"
        ? "The agent reached its model call limit."
        : "The agent reached its output limit.",
    );
  }

  if (loopResult.kind === "cancelled") signal.throwIfAborted();
}
