import type {
  AgentLoopOptions,
  AgentLoopOutcome,
  AgentOperationRecord,
  AgentSessionEvent,
  SessionLog,
} from "./agent-loop.types.ts";

export type TracedAgentSessionEvent = {
  readonly traceIdentifier: string;
} & (
  | AgentSessionEvent
  | { readonly kind: "trace_started" }
  | { readonly kind: "trace_finished"; readonly outcome: AgentLoopOutcome }
);

export type AgentTraceRecord = {
  readonly traceIdentifier: string;
  readonly sessionIdentifier: string;
  readonly startedAt: number;
  readonly finishedAt: number;
  readonly outcome: AgentLoopOutcome;
  readonly spans: readonly AgentOperationRecord[];
};

export type TracedAgentLoopOptions = Omit<AgentLoopOptions, "sessionLog" | "onEvent"> & {
  readonly sessionLog: SessionLog<TracedAgentSessionEvent>;
  readonly publishTrace: (trace: AgentTraceRecord) => void;
};
