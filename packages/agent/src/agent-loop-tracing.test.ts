import { assert, describe, expect, it, vi } from "vitest";

import { createAgentLoopTestContext } from "./agent-loop-test-context.ts";
import { runTracedAgentLoop } from "./agent-loop-tracing.ts";
import type { AgentTraceRecord, TracedAgentSessionEvent } from "./agent-loop-tracing.types.ts";

describe(runTracedAgentLoop, () => {
  it("propagates an asynchronous trace failure without publishing twice", async () => {
    const { options } = createTracedContext();
    const error = new Error("Trace write failed");
    const publishTrace = vi.fn<() => Promise<void>>().mockRejectedValue(error);

    await expect(runTracedAgentLoop({ ...options, publishTrace })).rejects.toBe(error);
    expect(publishTrace).toHaveBeenCalledOnce();
  });

  it("preserves both errors when the session and trace writes fail", async () => {
    const { options } = createTracedContext();
    const sessionError = new Error("Session write failed");
    const traceError = new Error("Trace write failed");

    vi.spyOn(options.sessionLog, "append").mockRejectedValue(sessionError);

    await expect(
      runTracedAgentLoop({ ...options, publishTrace: () => Promise.reject(traceError) }),
    ).rejects.toMatchObject({ errors: [sessionError, traceError] });
  });

  it("publishes only the root span when cancelled before the first model call", async () => {
    const { options, publishTrace } = createTracedContext();

    await runTracedAgentLoop({ ...options, signal: AbortSignal.abort() });

    expect(publishTrace.mock.calls[0]?.[0].spans).toMatchObject([
      { operation: { kind: "agent" }, result: "cancelled" },
    ]);
  });

  it("records the run limit separately from the successful model call", async () => {
    const { options, streamResponse, publishTrace } = createTracedContext();

    streamResponse.mockResolvedValueOnce({
      kind: "tool_calls",
      text: "",
      calls: [{ id: "read", name: "read", arguments: { path: "notes.txt" } }],
    });

    await runTracedAgentLoop({ ...options, maximumModelCalls: 1 });

    expect(publishTrace.mock.calls[0]?.[0]).toMatchObject({
      result: { kind: "limit_reached", limit: "model_calls" },
      spans: [
        { operation: { kind: "agent" }, result: "limit_reached" },
        { operation: { kind: "model" }, result: "completed" },
      ],
    });
  });

  it("publishes one trace for the session log and includes model and tool spans", async () => {
    // Arrange
    const { options, streamResponse, publishTrace, sessionEvents } = createTracedContext();

    streamResponse.mockResolvedValueOnce({
      kind: "tool_calls",
      text: "",
      calls: [{ id: "read", name: "read", arguments: "notes.txt" }],
    });

    // Act
    const loopResult = await runTracedAgentLoop(options);

    // Assert
    expect(loopResult).toEqual({ kind: "completed" });
    expect(publishTrace).toHaveBeenCalledOnce();
    const trace = publishTrace.mock.calls[0]?.[0];

    assert(trace);
    expect(trace.sessionId).toBe(options.sessionLog.sessionId);
    const [root, ...operations] = trace.spans;

    expect(trace.traceId).toMatch(/^(?!0+$)[0-9a-f]{32}$/);
    expect(root).toMatchObject({
      operation: { kind: "agent" },
      result: "completed",
    });
    expect(root).not.toHaveProperty("parentSpanId");
    expect(trace).not.toHaveProperty("startedAt");
    expect(trace).not.toHaveProperty("finishedAt");
    expect(new Set(trace.spans.map((span) => span.spanId)).size).toBe(trace.spans.length);

    for (const span of trace.spans) {
      expect(span.traceId).toBe(trace.traceId);
      expect(span.spanId).toMatch(/^(?!0+$)[0-9a-f]{16}$/);
    }

    for (const span of operations) {
      expect(span.parentSpanId).toBe(root.spanId);
      expect(span.startedAt).toBeGreaterThanOrEqual(root.startedAt);
      expect(span.finishedAt).toBeLessThanOrEqual(root.finishedAt);
    }

    expect(operations.map(({ operation }) => operation)).toEqual([
      { kind: "model" },
      { kind: "tool", name: "read", callId: "read" },
      { kind: "model" },
    ]);
    expect(sessionEvents.map(({ traceId }) => traceId)).toEqual(
      Array.from({ length: sessionEvents.length }, () => trace.traceId),
    );
    expect(sessionEvents[0]?.kind).toBe("trace_started");
    expect(sessionEvents.at(-1)).toMatchObject({ kind: "trace_finished", result: loopResult });
  });
});

function createTracedContext() {
  const { options, streamResponse } = createAgentLoopTestContext();
  const publishTrace = vi.fn<(trace: AgentTraceRecord) => void>();
  const sessionEvents: TracedAgentSessionEvent[] = [];
  const sessionLog = {
    ...options.sessionLog,
    async append(event: TracedAgentSessionEvent) {
      sessionEvents.push(event);
    },
  };

  return {
    options: { ...options, sessionLog, publishTrace },
    streamResponse,
    publishTrace,
    sessionEvents,
  };
}
