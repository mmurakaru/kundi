import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { runTracedAgentLoop } from "@kundi/agent/traced";
import type { AgentTraceRecord } from "@kundi/agent/traced/types";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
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
  response: {
    output: [REASONING_ITEM, FUNCTION_CALL_ITEM],
    usage: { input_tokens: 1200, input_tokens_details: { cached_tokens: 0 }, output_tokens: 18 },
  },
};

describe("read provider round trip", () => {
  for (const provider of ["openai", "xai"] as const) {
    it(`returns the file to ${provider} after the model response completes`, async () => {
      // Arrange
      const root = await createProviderTestDirectory();

      await writeFile(join(root, "README.md"), "A local coding agent.");
      await savedChatGPTAccount(Date.now() + 3_600_000);

      vi.stubEnv("XAI_API_KEY", "test-grok");
      let firstResponse = true;

      const requests = interceptRequests(() => {
        if (!firstResponse)
          return responsesStream(true, {
            input_tokens: 1400,
            input_tokens_details: { cached_tokens: 1024 },
            output_tokens: 2,
          });

        firstResponse = false;

        return providerEventStream([COMPLETION_EVENT]);
      });
      const signal = new AbortController().signal;
      const tools = await createToolRegistry(root);
      const model = await providers[provider].model("fixture-model", signal, tools.definitions);
      const onText = vi.fn<(text: string) => void>();
      const publishTrace = vi.fn<(trace: AgentTraceRecord) => void>();

      // Act
      const loopResult = await runTracedAgentLoop({
        publishTrace,
        prompt: "Describe this project.",
        maximumModelCalls: 2,
        signal,
        model,
        tools,
        sessionLog: {
          sessionIdentifier: "provider-round-trip",
          readMessages: async () => [],
          append: async () => {},
        },
        onText,
      });

      // Assert
      expect(loopResult).toEqual({ kind: "completed" });
      expect(onText.mock.calls).toEqual([["Hello"], ["!"]]);
      expect(publishTrace.mock.calls[0]?.[0].spans.map((span) => span.usage)).toEqual([
        { inputTokens: 1200, cachedInputTokens: 0, outputTokens: 18 },
        undefined,
        { inputTokens: 1400, cachedInputTokens: 1024, outputTokens: 2 },
      ]);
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
    });
  }
});
