import { readFile, stat } from "node:fs/promises";
import { runTracedAgentLoop } from "@kundi/agent/traced";
import type { AgentTraceRecord } from "@kundi/agent/traced/types";
import { describe, expect, it, vi } from "vitest";
import { openAIAccessToken } from "./openai-sign-in.ts";
import { providers } from "./providers.ts";
import {
  createProviderTestDirectory,
  interceptRequests,
  providerEventStream,
  responsesStream,
  savedChatGPTAccount,
} from "../../test/provider-test-fixtures.ts";

const signal = new AbortController().signal;

describe("OpenAI provider", () => {
  it("emits only the missing suffix from completed output text", async () => {
    await savedChatGPTAccount(Date.now() + 3_600_000);
    const output = [
      { type: "message", content: [{ type: "output_text", text: "Hello" }] },
      { type: "message", content: [{ type: "output_text", text: " world!" }] },
    ];
    const events = [
      { type: "response.output_text.delta", delta: "Hello world" },
      { type: "response.completed", response: { output } },
    ];

    interceptRequests(() => providerEventStream(events));
    const model = await providers.openai.model(providers.openai.defaultModel, signal);
    const onText = vi.fn<(text: string) => void>();
    const response = await model.streamResponse({
      messages: [{ role: "user", text: "Hello" }],
      signal,
      onText,
    });

    expect(response).toEqual({ kind: "completed", text: "Hello world!" });
    expect(onText.mock.calls.flat().join("")).toBe("Hello world!");
  });

  it("uses corrected final text when the response also calls a tool", async () => {
    await savedChatGPTAccount(Date.now() + 3_600_000);
    const output = [
      { type: "message", content: [{ type: "output_text", text: "Reading the file" }] },
      { type: "function_call", call_id: "one", name: "read", arguments: "{}" },
    ];
    const events = [
      { type: "response.output_text.delta", delta: "Checking" },
      { type: "response.completed", response: { output } },
    ];

    interceptRequests(() => providerEventStream(events));
    const model = await providers.openai.model(providers.openai.defaultModel, signal);
    const response = await model.streamResponse({
      messages: [{ role: "user", text: "Read this" }],
      signal,
      onText: vi.fn(),
    });

    expect(response).toMatchObject({ kind: "tool_calls", text: "Reading the file" });
  });

  it("requests the terminal effort and reports the effort in the response", async () => {
    await savedChatGPTAccount(Date.now() + 3_600_000);
    const events = [
      { type: "response.completed", response: { output: [], reasoning: { effort: "high" } } },
    ];
    const requests = interceptRequests(() => providerEventStream(events));
    const onEffort = vi.fn<(effort: string) => void>();
    const model = await providers.openai.model(providers.openai.defaultModel, signal, [], {
      effort: providers.openai.effort,
      onEffort,
    });

    await model.streamResponse({
      messages: [{ role: "user", text: "Hello" }],
      signal,
      onText: vi.fn(),
    });

    await expect(requests[0]?.json()).resolves.toMatchObject({
      model: "gpt-6.3-astra",
      reasoning: { effort: "medium" },
    });
    expect(onEffort).toHaveBeenCalledWith("high");
  });

  it.each([
    {
      event: "error",
      data: { error: { code: "server_error", type: "provider_error", message: "private details" } },
      message: "Model request failed.",
      details: { code: "server_error", type: "provider_error", requestId: "req_fixture" },
      usage: undefined,
    },
    {
      event: "response.failed",
      data: {
        type: "response.failed",
        response: {
          error: { code: "server_error", message: "private details" },
          usage: {
            input_tokens: 123,
            output_tokens: 1,
            input_tokens_details: { cached_tokens: 0 },
          },
        },
      },
      message: "The provider could not complete its response.",
      details: { code: "server_error", requestId: "req_fixture" },
      usage: { inputTokens: 123, outputTokens: 1, cachedInputTokens: 0 },
    },
  ])(
    "records diagnostic fields for a streamed $event",
    async ({ event, data, message, details, usage }) => {
      await savedChatGPTAccount(Date.now() + 3_600_000);
      interceptRequests(
        () =>
          new Response(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`, {
            headers: { "content-type": "text/event-stream", "x-request-id": "req_fixture" },
          }),
      );
      const publishTrace = vi.fn<(trace: AgentTraceRecord) => void>();
      const result = await runTracedAgentLoop({
        prompt: "Hello",
        maximumModelCalls: 1,
        signal,
        model: await providers.openai.model("fixture-model", signal),
        tools: { run: async () => null },
        sessionLog: {
          sessionId: "fixture",
          readMessages: async () => [],
          append: async () => {},
        },
        publishTrace,
        onText: vi.fn(),
      });
      const trace = publishTrace.mock.calls[0]?.[0];

      expect(result).toEqual({ kind: "failed", message });
      expect(trace?.spans[0].result).toBe("failed");
      expect(trace?.spans[1]?.result).toBe("failed");
      expect(trace?.spans[1]?.error).toEqual(details);
      expect(trace?.spans[1]?.usage).toEqual(usage);
      expect(JSON.stringify(trace)).not.toContain("private details");
    },
  );

  it("reports cache writes and the reason a reusable prefix was missed", async () => {
    await savedChatGPTAccount(Date.now() + 3_600_000);
    const completion = {
      type: "response.completed",
      response: {
        output: [],
        usage: {
          input_tokens: 1800,
          input_tokens_details: { cached_tokens: 0, cache_write_tokens: 1800 },
          output_tokens: 42,
        },
        prompt_cache_diagnostics: {
          type: "cache_miss",
          reason: "input_changed",
          cache_missed_tokens: 1400,
          comparison_reusable_tokens: 1400,
        },
      },
    };

    interceptRequests(() => providerEventStream([completion]));
    const model = await providers.openai.model(providers.openai.defaultModel, signal);
    const response = await model.streamResponse({
      messages: [{ role: "user", text: "Hello" }],
      signal,
      onText: vi.fn(),
    });

    expect(response.usage).toEqual({
      inputTokens: 1800,
      cachedInputTokens: 0,
      cacheWriteTokens: 1800,
      outputTokens: 42,
      promptCacheDiagnostics: {
        type: "cache_miss",
        reason: "input_changed",
        cacheMissedTokens: 1400,
        comparisonReusableTokens: 1400,
      },
    });
  });

  it("uses the saved ChatGPT token and selects the default model regardless of catalog order", async () => {
    // Arrange
    await savedChatGPTAccount(Date.now() + 3_600_000);
    const requests = interceptRequests((request) => {
      if (request.method === "GET") {
        return Response.json({
          models: [
            { slug: "gpt-6.2-astra", visibility: "list" },
            { slug: "gpt-6.3-astra", visibility: "list" },
          ],
        });
      }

      return responsesStream();
    });
    const onText = vi.fn<(text: string) => void>();

    // Act
    const model = await providers.openai.model(undefined, signal);
    const response = await model.streamResponse({
      messages: [{ role: "user", text: "Hello" }],
      signal,
      onText,
    });

    // Assert
    expect(requests.map((request) => [request.url, request.headers.get("authorization")])).toEqual([
      ["https://api.openai.com/v1/models", "Bearer test-access"],
      ["https://api.openai.com/v1/responses", "Bearer test-access"],
    ]);
    await expect(requests[1]?.json()).resolves.toMatchObject({
      model: "gpt-6.3-astra",
      input: [{ role: "user", content: "Hello" }],
      store: false,
      stream: true,
    });
    expect(onText.mock.calls).toEqual([["Hello"], ["!"]]);
    expect(response).toEqual({ kind: "completed", text: "Hello!" });
  });

  it("asks for a model override when the default is unavailable", async () => {
    // Arrange
    await savedChatGPTAccount(Date.now() + 3_600_000);
    interceptRequests(() =>
      Response.json({
        models: [
          { slug: "gpt-6.2-astra", visibility: "list" },
          { slug: "gpt-6.3-astra", visibility: "hidden" },
        ],
      }),
    );

    // Act
    const model = providers.openai.model(undefined, signal);

    // Assert
    await expect(model).rejects.toThrow("Specify a model with --model.");
  });

  it("serializes refreshes and saves the rotated credentials with owner-only permissions", async () => {
    // Arrange
    const { filename } = await savedChatGPTAccount(0);
    const requests = interceptRequests(() =>
      Response.json({
        access_token: "next-access",
        refresh_token: "next-refresh",
        token_type: "Bearer",
        expires_in: 3600,
      }),
    );

    // Act
    const tokens = await Promise.all([openAIAccessToken(signal), openAIAccessToken(signal)]);

    // Assert
    expect(tokens).toEqual(["next-access", "next-access"]);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe("https://auth.openai.com/api/accounts/oauth/token");
    await expect(requests[0]?.text()).resolves.toBe(
      "grant_type=refresh_token&client_id=oaiapp_test&refresh_token=test-refresh&resource=https%3A%2F%2Fapi.openai.com%2Fv1",
    );
    expect(JSON.parse(await readFile(filename, "utf8"))).toMatchObject({
      registrations: [
        { credentials: { access_token: "next-access", refresh_token: "next-refresh" } },
      ],
    });
    expect((await stat(filename)).mode & 0o777).toBe(0o600);
  });
});

describe("xAI provider", () => {
  it("keeps token counts at the output limit without assuming a cache miss", async () => {
    vi.stubEnv("XDG_STATE_HOME", await createProviderTestDirectory());
    vi.stubEnv("XAI_API_KEY", "test-grok");
    const event = {
      type: "response.incomplete",
      response: {
        incomplete_details: { reason: "max_output_tokens" },
        usage: { input_tokens: 200, output_tokens: 50 },
      },
    };

    interceptRequests(() => providerEventStream([event]));
    const model = await providers.xai.model(undefined, signal);
    const response = await model.streamResponse({
      messages: [{ role: "user", text: "Hello" }],
      signal,
      onText: vi.fn(),
    });

    expect(response).toStrictEqual({
      kind: "output_limit",
      text: "",
      usage: { inputTokens: 200, outputTokens: 50 },
    });
  });

  it.each([
    ["Connect Timeout Error", "Model request timed out."],
    ["fetch failed", "Could not connect to the model provider."],
  ])("reports the model request failure for %s", async (failure, message) => {
    vi.stubEnv("XDG_STATE_HOME", await createProviderTestDirectory());
    vi.stubEnv("XAI_API_KEY", "test-grok");
    interceptRequests(() => {
      throw new TypeError(failure);
    });
    const model = await providers.xai.model(undefined, signal);

    await expect(
      model.streamResponse({
        messages: [{ role: "user", text: "Hello" }],
        signal,
        onText: vi.fn(),
      }),
    ).resolves.toEqual({ kind: "failed", message });
  });

  it("uses an environment key when no Grok subscription is saved", async () => {
    // Arrange
    vi.stubEnv("XDG_STATE_HOME", await createProviderTestDirectory());
    vi.stubEnv("XAI_API_KEY", "test-grok");
    const requests = interceptRequests(() => responsesStream());
    const onText = vi.fn<(text: string) => void>();

    // Act
    const model = await providers.xai.model(undefined, signal);
    const response = await model.streamResponse({
      messages: [{ role: "user", text: "Hello" }],
      signal,
      onText,
    });

    // Assert
    expect(requests.map((request) => [request.url, request.headers.get("authorization")])).toEqual([
      ["https://api.x.ai/v1/responses", "Bearer test-grok"],
    ]);
    await expect(requests[0]?.json()).resolves.toMatchObject({
      model: "grok-4.7",
      input: [{ role: "user", content: "Hello" }],
      store: false,
      stream: true,
    });
    expect(response).toEqual({ kind: "completed", text: "Hello!" });
  });

  it("reports a stream that ends without a completed response", async () => {
    // Arrange
    vi.stubEnv("XDG_STATE_HOME", await createProviderTestDirectory());
    vi.stubEnv("XAI_API_KEY", "test-grok");
    interceptRequests(() => responsesStream(false));
    const model = await providers.xai.model("grok-4.7", signal);

    // Act
    const response = model.streamResponse({
      messages: [{ role: "user", text: "Hello" }],
      signal,
      onText: vi.fn(),
    });

    // Assert
    await expect(response).resolves.toEqual({
      kind: "failed",
      message: "The model stream ended before completion.",
    });
  });
});
