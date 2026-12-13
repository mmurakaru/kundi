import type {
  AgentLoopOptions,
  AgentLoopResult,
  AgentOperationRecord,
  AgentSessionEvent,
  SessionLog,
} from "./agent-loop.types.ts";

export type TracedAgentSessionEvent = {
  readonly traceId: string;
} & (
  | AgentSessionEvent
  | { readonly kind: "trace_started" }
  | { readonly kind: "trace_finished"; readonly result: AgentLoopResult }
);

type SpanIds = {
  readonly traceId: string;
  readonly spanId: string;
};

type AgentRootSpan = SpanIds & {
  readonly operation: { readonly kind: "agent" };
  readonly startedAt: number;
  readonly finishedAt: number;
  readonly result: AgentLoopResult["kind"];
};

export type AgentOperationSpan = SpanIds &
  AgentOperationRecord & {
    readonly parentSpanId: string;
  };

export type AgentTraceRecord = {
  readonly traceId: string;
  readonly sessionId: string;
  readonly result: AgentLoopResult;
  readonly spans: readonly [AgentRootSpan, ...AgentOperationSpan[]];
};

export type TracedAgentLoopOptions = Omit<AgentLoopOptions, "sessionLog" | "onEvent"> & {
  readonly sessionLog: SessionLog<TracedAgentSessionEvent>;
  readonly publishTrace: (trace: AgentTraceRecord) => void | Promise<void>;
};
