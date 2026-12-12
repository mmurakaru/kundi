type StructuredValue =
  | null
  | boolean
  | number
  | string
  | readonly StructuredValue[]
  | { readonly [key: string]: StructuredValue };

export type AgentToolCall = {
  readonly identifier: string;
  readonly name: string;
  readonly arguments: StructuredValue;
};

export type AgentMessage =
  | { readonly role: "user"; readonly text: string }
  | {
      readonly role: "assistant";
      readonly text: string;
      readonly toolCalls: readonly AgentToolCall[];
    }
  | { readonly role: "tool"; readonly callIdentifier: string; readonly result: AgentToolResult };

export type AgentToolResult =
  | { readonly kind: "success"; readonly output: StructuredValue }
  | { readonly kind: "error" | "skipped"; readonly message: string };

export type ModelUsage = {
  readonly inputTokens: number;
  readonly cachedInputTokens?: number;
  readonly cacheWriteTokens?: number;
  readonly promptCacheDiagnostics?:
    | { readonly type: "cache_hit" | "comparison_response_not_found" | "unavailable" }
    | {
        readonly type: "cache_miss";
        readonly reason: string;
        readonly cacheMissedTokens: number;
        readonly comparisonReusableTokens?: number;
      };
  readonly outputTokens: number;
};

export type AgentModelFailure = {
  readonly kind: "failed";
  readonly message: string;
  readonly error?: ModelErrorDetails;
};

export type AgentModelResponse = {
  readonly usage?: ModelUsage;
} & (
  | { readonly kind: "completed" | "output_limit"; readonly text: string }
  | { readonly kind: "tool_calls"; readonly text: string; readonly calls: readonly AgentToolCall[] }
  | AgentModelFailure
);

export type AgentLoopResult =
  | { readonly kind: "completed" | "cancelled" }
  | { readonly kind: "limit_reached"; readonly limit: "model_calls" | "model_output" }
  | { readonly kind: "failed"; readonly message: string };

export type AgentSessionEvent =
  | { readonly kind: "message_added"; readonly message: AgentMessage }
  | { readonly kind: "tool_started"; readonly callIdentifier: string };

export type SessionLog<Event = AgentSessionEvent> = {
  readonly sessionIdentifier: string;
  readMessages(): Promise<readonly AgentMessage[]>;
  append(event: Event): Promise<void>;
};

export type AgentOperation =
  | { readonly kind: "model" }
  | { readonly kind: "tool"; readonly name: string; readonly callIdentifier: string };

export type ModelErrorDetails = {
  readonly code?: string;
  readonly type?: string;
  readonly requestId?: string;
};

export type AgentOperationRecord = {
  readonly operation: AgentOperation;
  readonly usage?: ModelUsage;
  readonly error?: ModelErrorDetails;
  readonly startedAt: number;
  readonly finishedAt: number;
  readonly result: "completed" | "cancelled" | "failed";
};

export type AgentLoopEvent =
  | { readonly kind: "run_started"; readonly startedAt: number }
  | { readonly kind: "operation_finished"; readonly record: AgentOperationRecord }
  | {
      readonly kind: "run_finished";
      readonly finishedAt: number;
      readonly result: AgentLoopResult;
    };

export type AgentLoopOptions = {
  readonly prompt: string;
  readonly maximumModelCalls: number;
  readonly signal: AbortSignal;
  readonly sessionLog: SessionLog;
  readonly model: {
    streamResponse(input: {
      readonly messages: readonly AgentMessage[];
      readonly signal: AbortSignal;
      readonly onText: (text: string) => void;
    }): Promise<AgentModelResponse>;
  };
  readonly tools: {
    run(call: AgentToolCall, signal: AbortSignal): Promise<StructuredValue>;
  };
  readonly onEvent?: (event: AgentLoopEvent) => void;
  readonly onText: (text: string) => void;
};
