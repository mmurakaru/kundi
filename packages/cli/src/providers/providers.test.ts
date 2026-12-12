import { readFile, stat } from "node:fs/promises";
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
  it("uses the saved ChatGPT token and selects the default model regardless of catalog order", async () => {
    // Arrange
    await savedChatGPTAccount(Date.now() + 3_600_000);
    const requests = interceptRequests((request) => {
      if (request.method === "GET") {
        return Response.json({
          models: [
            { slug: "gpt-6.2-astra", visibility: "list" },
            { slug: "gpt-6.2-sol", visibility: "list" },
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
      model: "gpt-6.2-sol",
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
          { slug: "gpt-6.2-sol", visibility: "hidden" },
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
    ).rejects.toThrow(message);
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

  it("rejects a stream that ends without a completed response", async () => {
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
    await expect(response).rejects.toThrow("The model stream ended before completion.");
  });
});
