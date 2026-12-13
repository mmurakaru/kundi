import type { AgentLoopOptions, AgentToolCall, SessionLog } from "@kundi/agent";

type MockToolOutput = Awaited<ReturnType<AgentLoopOptions["tools"]["run"]>>;

export type MockTranscriptMessage = Awaited<ReturnType<SessionLog["readMessages"]>>[number];

export type MockModelResponse = Awaited<ReturnType<AgentLoopOptions["model"]["streamResponse"]>>;

export type MockHandler = {
  readonly identifier: string;
  readonly failureMessage: string;
  request(target: string): Omit<AgentToolCall, "identifier">;
  respond(output: MockToolOutput): MockModelResponse;
};

export type MockCommandOptions = {
  readonly help?: boolean | undefined;
  readonly json?: boolean | undefined;
  readonly model?: string | undefined;
  readonly provider?: string | undefined;
};
