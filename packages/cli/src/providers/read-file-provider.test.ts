import { readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { runTracedAgentLoop } from "@kundi/agent/traced";
import type { TracedAgentLoopOptions } from "@kundi/agent/traced/types";
import { assert, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createLocalAgentSession } from "../local-agent-session.ts";
import { providers } from "./providers.ts";
import { createToolRegistry } from "@kundi/tools";
import {
  createProviderTestDirectory,
  interceptRequests,
  providerEventStream,
  responsesStream,
  savedChatGPTAccount,
} from "../../test/provider-test-fixtures.ts";

const REASONING_ITEM = {
  type: "reasoning",
  id: "rs_1",
  summary: [],
  encrypted_content: "test-reasoning",
};
const FUNCTION_CALL_ITEM = {
  type: "function_call",
  status: "completed",
  id: "fc_1",
  call_id: "call_1",
  name: "read",
  arguments: '{"path":"README.md"}',
};
const COMPLETION_EVENT = {
  type: "response.completed",
  response: { output: [REASONING_ITEM, FUNCTION_CALL_ITEM] },
};

describe("read provider round trip", () => {
  for (const provider of ["openai", "xai"] as const) {
    it(`returns the file to ${provider} after the model response completes`, async () => {
      // Arrange
      const root = await createProviderTestDirectory();

      await writeFile(join(root, "README.md"), "A local coding agent.");
      const { filename } = await savedChatGPTAccount(Date.now() + 3_600_000);
      const session = await createLocalAgentSession();

      vi.stubEnv("XAI_API_KEY", "test-grok");
      let firstResponse = true;

      const requests = interceptRequests(() => {
        if (!firstResponse) return responsesStream();

        firstResponse = false;

        return providerEventStream([COMPLETION_EVENT]);
      });
      const signal = new AbortController().signal;
      const tools = await createToolRegistry(root);
      const model = await providers[provider].model("fixture-model", signal, tools.definitions);
      const publishTrace = vi.fn<TracedAgentLoopOptions["publishTrace"]>();
      const onText = vi.fn<TracedAgentLoopOptions["onText"]>();

      // Act
      const loopResult = await runTracedAgentLoop({
        prompt: "Describe this project.",
        maximumModelCalls: 2,
        signal,
        model,
        tools,
        sessionLog: session.log,
        publishTrace,
        onText,
      });

      const trace = publishTrace.mock.calls[0]?.[0];

      assert(trace);
      await session.writeTrace(trace);

      // Assert
      expect(loopResult).toEqual({ kind: "completed" });
      expect(onText.mock.calls).toEqual([["Hello"], ["!"]]);
      const initialRequest = z
        .looseObject({ tools: z.array(z.looseObject({ name: z.string() })) })
        .parse(await requests[0]?.json());

      expect(initialRequest).toMatchObject({
        include: ["reasoning.encrypted_content"],
        input: [{ role: "user", content: "Describe this project." }],
      });
      expect(initialRequest.tools.map((tool) => tool.name)).toEqual([
        "read",
        "glob",
        "grep",
        "edit",
        "write",
      ]);
      expect(initialRequest.tools[0]).toMatchObject({
        type: "function",
        name: "read",
        parameters: { required: ["path"], additionalProperties: false },
      });
      await expect(requests[1]?.json()).resolves.toMatchObject({
        input: [
          { role: "user", content: "Describe this project." },
          REASONING_ITEM,
          FUNCTION_CALL_ITEM,
          {
            type: "function_call_output",
            call_id: "call_1",
            output:
              '{"kind":"success","output":{"path":"README.md","content":"A local coding agent.","truncated":false}}',
          },
        ],
      });
      expect(trace.spans.map((span) => span.operation.kind)).toEqual(["model", "tool", "model"]);
      const sessionDirectory = join(
        dirname(dirname(filename)),
        "sessions",
        session.log.sessionIdentifier,
      );
      const messagesFile = join(sessionDirectory, "messages.jsonl");
      const entries = (await readFile(messagesFile, "utf8"))
        .trimEnd()
        .split("\n")
        .map((line) => JSON.parse(line));

      expect(entries).toMatchObject([
        {
          traceIdentifier: trace.traceIdentifier,
          message: { role: "user", text: "Describe this project." },
        },
        { message: { role: "assistant", toolCalls: [{ identifier: "call_1" }] } },
        { message: { role: "tool", result: { output: { content: "A local coding agent." } } } },
        { message: { role: "assistant", text: "Hello!" } },
      ]);
      expect(
        JSON.parse(
          await readFile(join(sessionDirectory, "traces", `${trace.traceIdentifier}.json`), "utf8"),
        ),
      ).toEqual(trace);
      expect((await stat(messagesFile)).mode & 0o777).toBe(0o600);
    });
  }
});
