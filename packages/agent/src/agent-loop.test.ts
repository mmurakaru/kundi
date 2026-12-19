import { describe, expect, it } from "vitest";

import {
  createAgentLoopTestContext,
  pauseAgentLoopTestOperation,
} from "./agent-loop-test-context.ts";
import { type AgentLoopOptions, runAgentLoop } from "./agent-loop.ts";

const READ_CALL = {
  id: "read",
  name: "read",
  arguments: "notes.txt",
};

const EDIT_CALL = {
  id: "edit",
  name: "edit_file",
  arguments: "notes.txt",
};

type ModelResponse = Awaited<ReturnType<AgentLoopOptions["model"]["streamResponse"]>>;

describe(runAgentLoop, () => {
  it.each([{}, { maximumModelCalls: Infinity }])(
    "continues across tool rounds with %o",
    async (limit) => {
      const { options, streamResponse } = createAgentLoopTestContext();
      const { maximumModelCalls: _maximumModelCalls, ...run } = options;

      streamResponse
        .mockResolvedValueOnce({ kind: "tool_calls", text: "", calls: [READ_CALL] })
        .mockResolvedValueOnce({ kind: "tool_calls", text: "", calls: [EDIT_CALL] });

      await expect(runAgentLoop({ ...run, ...limit })).resolves.toEqual({ kind: "completed" });
    },
  );

  it("stops the run on a model failure", async () => {
    const { options, streamResponse } = createAgentLoopTestContext();
    const message = "Model unavailable";

    streamResponse.mockResolvedValueOnce({ kind: "failed", message });

    await expect(runAgentLoop(options)).resolves.toEqual({ kind: "failed", message });
    expect(streamResponse).toHaveBeenCalledOnce();
  });

  it("keeps cancellation when the provider returns a failure after abort", async () => {
    const { options, streamResponse } = createAgentLoopTestContext();
    const controller = new AbortController();

    streamResponse.mockImplementationOnce(async () => {
      controller.abort();

      return { kind: "failed", message: "Model request failed." };
    });

    await expect(runAgentLoop({ ...options, signal: controller.signal })).resolves.toEqual({
      kind: "cancelled",
    });
  });

  it("waits for the full model response before running a tool", async () => {
    // Arrange
    const { options, streamResponse, runTool } = createAgentLoopTestContext();
    const modelResponse = pauseAgentLoopTestOperation<ModelResponse>();

    streamResponse.mockImplementationOnce(modelResponse.run);

    // Act
    const completion = runAgentLoop(options);

    // Assert
    try {
      await modelResponse.started;
      expect(runTool).not.toHaveBeenCalled();
    } finally {
      modelResponse.finish({ kind: "tool_calls", text: "", calls: [READ_CALL] });
      await completion;
    }

    expect(runTool).toHaveBeenCalledExactlyOnceWith(READ_CALL, options.signal);
  });

  it("runs tools in order and records their results before the next model request", async () => {
    // Arrange
    const { options, streamResponse, runTool, sessionEvents } = createAgentLoopTestContext();
    const firstTool = pauseAgentLoopTestOperation<string>();
    let recordedCallsAtNextRequest: string[] = [];

    streamResponse
      .mockResolvedValueOnce({
        kind: "tool_calls",
        text: "",
        calls: [READ_CALL, EDIT_CALL],
      })
      .mockImplementationOnce(async () => {
        recordedCallsAtNextRequest = sessionEvents.flatMap((event) =>
          event.kind === "message_added" && event.message.role === "tool"
            ? [event.message.callId]
            : [],
        );

        return { kind: "completed", text: "Done" };
      });
    runTool.mockImplementationOnce(firstTool.run).mockResolvedValueOnce("file updated");

    // Act
    const completion = runAgentLoop(options);

    // Assert
    try {
      await firstTool.started;
      expect(runTool).toHaveBeenCalledExactlyOnceWith(READ_CALL, options.signal);
      expect(streamResponse).toHaveBeenCalledTimes(1);
    } finally {
      firstTool.finish("file content");
      await completion;
    }

    await expect(completion).resolves.toEqual({ kind: "completed" });
    expect(runTool).toHaveBeenNthCalledWith(2, EDIT_CALL, options.signal);
    expect(recordedCallsAtNextRequest).toEqual(["read", "edit"]);
    expect(streamResponse.mock.calls[1]?.[0].messages.slice(-2)).toMatchObject([
      { role: "tool", callId: "read" },
      { role: "tool", callId: "edit" },
    ]);
  });
});
