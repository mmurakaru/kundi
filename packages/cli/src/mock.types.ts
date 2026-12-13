import type { AgentLoopOptions, AgentToolCall, SessionLog } from "@kundi/agent";

type MockToolOutput = Awaited<ReturnType<AgentLoopOptions["tools"]["run"]>>;

export type MockTranscriptMessage = Awaited<ReturnType<SessionLog["readMessages"]>>[number];

export type MockScenario = {
  readonly input: string;
  readonly description: string;
  start(input: string): MockStep;
};

export type MockStep = {
  readonly call: AgentToolCall;
  readonly failureMessage: string;
  respond(output: MockToolOutput): MockStep | { readonly text: string };
};

export type MockCommandOptions = {
  readonly help?: boolean | undefined;
  readonly json?: boolean | undefined;
  readonly last?: boolean | undefined;
  readonly model?: string | undefined;
  readonly provider?: string | undefined;
};
