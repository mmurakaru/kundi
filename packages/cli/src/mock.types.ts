import type { AgentLoopOptions, AgentToolCall, SessionLog } from "@kundi/agent";

type MockToolOutput = Awaited<ReturnType<AgentLoopOptions["tools"]["run"]>>;

export type MockTranscriptMessage = Awaited<ReturnType<SessionLog["readMessages"]>>[number];

export type MockOption = {
  readonly type: "string";
  readonly input: string;
  readonly description: string;
  readonly valueDescription: string;
};

export type MockScenario = {
  readonly input: string;
  readonly description: string;
  readonly options?: Readonly<Record<string, MockOption>>;
  start(input: string, options: ReadonlyMap<string, string>): MockStep;
};

export type MockStep = {
  readonly call: AgentToolCall;
  readonly failureMessage: string;
  respond(output: MockToolOutput): MockStep | { readonly text: string };
};

export type MockCommandOptions = {
  readonly scenarioOptions: ReadonlyMap<string, string>;
  readonly help?: boolean | undefined;
  readonly json?: boolean | undefined;
  readonly last?: boolean | undefined;
  readonly model?: string | undefined;
  readonly provider?: string | undefined;
};
