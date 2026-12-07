import { assert, describe, expect, it, vi } from "vitest";

import { createAgentLoopTestContext } from "./agent-loop-test-context.ts";
import { runTracedAgentLoop } from "./agent-loop-tracing.ts";
import type { AgentTraceRecord, TracedAgentSessionEvent } from "./agent-loop-tracing.types.ts";

describe(runTracedAgentLoop, () => {
  it("publishes one trace for the session log and includes model and tool spans", async () => {
    // Arrange
    const { options, streamResponse } = createAgentLoopTestContext();
    const publishTrace = vi.fn<(trace: AgentTraceRecord) => void>();
    const sessionEvents: TracedAgentSessionEvent[] = [];

    streamResponse.mockResolvedValueOnce({
      kind: "tool_calls",
      text: "",
      calls: [{ identifier: "read", name: "read", arguments: "notes.txt" }],
    });

    // Act
    const loopResult = await runTracedAgentLoop({
      ...options,
      publishTrace,
      sessionLog: {
        ...options.sessionLog,
        async append(event) {
          sessionEvents.push(event);
        },
      },
    });

    // Assert
    expect(loopResult).toEqual({ kind: "completed" });
    expect(publishTrace).toHaveBeenCalledOnce();
    const trace = publishTrace.mock.calls[0]?.[0];

    assert(trace);
    expect(trace.sessionIdentifier).toBe(options.sessionLog.sessionIdentifier);
    expect(trace.spans.map(({ operation }) => operation)).toEqual([
      { kind: "model" },
      { kind: "tool", name: "read", callIdentifier: "read" },
      { kind: "model" },
    ]);
    expect(sessionEvents.map(({ traceIdentifier }) => traceIdentifier)).toEqual(
      Array.from({ length: sessionEvents.length }, () => trace.traceIdentifier),
    );
    expect(sessionEvents[0]?.kind).toBe("trace_started");
    expect(sessionEvents.at(-1)).toMatchObject({ kind: "trace_finished", result: loopResult });
  });
});
