import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  createProviderTestDirectory,
  interceptRequests,
  responsesStream,
} from "../../test/provider-test-fixtures.ts";
import { writeLocalFile } from "../local-files.ts";
import { providers } from "./providers.ts";
import { signInWithXai, xaiAccessToken } from "./xai-sign-in.ts";

const DEVICE_ENDPOINT = "https://auth.x.ai/oauth2/device/code";
const TOKEN_ENDPOINT = "https://auth.x.ai/oauth2/token";
const DEVICE_RESPONSE = {
  device_code: "test-device",
  user_code: "TEST-CODE",
  verification_uri: "https://auth.x.ai/activate",
  expires_in: 30,
  interval: 0.001,
};
const TOKEN_RESPONSE = {
  access_token: "test-subscription",
  refresh_token: "test-refresh",
  token_type: "Bearer",
  expires_in: 3600,
};

async function xaiCredentialFixture(): Promise<string> {
  const directory = await createProviderTestDirectory();

  vi.stubEnv("XDG_STATE_HOME", directory);
  vi.stubEnv("SSH_CONNECTION", "test-connection");

  return join(directory, "kundi", "auth", "xai.json");
}

describe("Grok subscription authentication", () => {
  it("polls until approved, saves credentials, and prefers the subscription for inference", async () => {
    // Arrange
    const filename = await xaiCredentialFixture();

    vi.stubEnv("XAI_API_KEY", "test-api-key");
    let attempts = 0;

    const requests = interceptRequests((request) => {
      if (request.url === DEVICE_ENDPOINT) return Response.json(DEVICE_RESPONSE);

      if (request.url !== TOKEN_ENDPOINT) return responsesStream();

      attempts++;

      return attempts === 1
        ? Response.json({ error: "authorization_pending" }, { status: 400 })
        : Response.json(TOKEN_RESPONSE);
    });
    const signal = new AbortController().signal;

    // Act
    await providers.xai.login(signal);
    const model = await providers.xai.model(undefined, signal);
    const result = await model.streamResponse({
      messages: [{ role: "user", text: "Hello" }],
      signal,
      onText: vi.fn(),
    });

    // Assert
    expect(requests.map((request) => request.url)).toEqual([
      DEVICE_ENDPOINT,
      TOKEN_ENDPOINT,
      TOKEN_ENDPOINT,
      "https://api.x.ai/v1/responses",
    ]);
    expect(requests[0]?.headers.get("content-type")).toContain("application/x-www-form-urlencoded");
    const startForm = await requests[0]?.text();
    const pollForm = await requests[1]?.text();

    expect(Object.fromEntries(new URLSearchParams(startForm))).toEqual({
      client_id: "b1a00492-073a-47ea-816f-4c329264a828",
      scope: "openid profile email offline_access grok-cli:access api:access",
      referrer: "kundi",
    });
    expect(Object.fromEntries(new URLSearchParams(pollForm))).toEqual({
      client_id: "b1a00492-073a-47ea-816f-4c329264a828",
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      device_code: "test-device",
    });
    expect(requests[3]?.headers.get("authorization")).toBe("Bearer test-subscription");
    expect(result).toEqual({ kind: "completed", text: "Hello!" });
    expect((await stat(filename)).mode & 0o777).toBe(0o600);
    expect(JSON.parse(await readFile(filename, "utf8"))).toMatchObject({
      accessToken: "test-subscription",
      refreshToken: "test-refresh",
    });
  });

  it("serializes concurrent refreshes and preserves the previous refresh token when omitted", async () => {
    // Arrange
    const filename = await xaiCredentialFixture();

    await writeLocalFile(
      filename,
      JSON.stringify({
        accessToken: "expired-access",
        refreshToken: "test-refresh",
        expiresAt: 0,
      }),
    );
    const requests = interceptRequests(() =>
      Response.json({
        access_token: "new-access",
        expires_in: 3600,
      }),
    );
    const signal = new AbortController().signal;

    // Act
    const accessTokens = await Promise.all([xaiAccessToken(signal), xaiAccessToken(signal)]);

    // Assert
    expect(accessTokens).toEqual(["new-access", "new-access"]);
    expect(requests.map((request) => request.url)).toEqual([TOKEN_ENDPOINT]);
    const refreshForm = await requests[0]?.text();

    expect(Object.fromEntries(new URLSearchParams(refreshForm))).toMatchObject({
      grant_type: "refresh_token",
      refresh_token: "test-refresh",
    });
    expect(JSON.parse(await readFile(filename, "utf8"))).toMatchObject({
      accessToken: "new-access",
      refreshToken: "test-refresh",
    });
  });

  it("stops on denial without saving credentials", async () => {
    // Arrange
    const filename = await xaiCredentialFixture();
    const requests = interceptRequests((request) =>
      request.url === DEVICE_ENDPOINT
        ? Response.json(DEVICE_RESPONSE)
        : Response.json({ error: "access_denied" }, { status: 400 }),
    );

    // Act
    const result = signInWithXai(new AbortController().signal);

    // Assert
    await expect(result).rejects.toThrow("Grok sign-in was denied.");
    expect(requests).toHaveLength(2);
    await expect(stat(filename)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("rejects a verification link that does not use HTTPS", async () => {
    // Arrange
    await xaiCredentialFixture();
    const requests = interceptRequests(() =>
      Response.json({ ...DEVICE_RESPONSE, verification_uri: "http://auth.x.ai/activate" }),
    );

    // Act
    const result = signInWithXai(new AbortController().signal);

    // Assert
    await expect(result).rejects.toThrow("Grok returned an invalid device authorization.");
    expect(requests.map((request) => request.url)).toEqual([DEVICE_ENDPOINT]);
  });

  it("stops polling when its caller cancels", async () => {
    // Arrange
    await xaiCredentialFixture();
    const cancellation = new AbortController();
    const requests = interceptRequests((request) => {
      if (request.url === DEVICE_ENDPOINT) return Response.json(DEVICE_RESPONSE);

      cancellation.abort(new Error("Cancelled by caller."));

      return Response.json({ error: "authorization_pending" }, { status: 400 });
    });

    // Act
    const result = signInWithXai(cancellation.signal);

    // Assert
    await expect(result).rejects.toThrow("Cancelled by caller.");
    expect(requests).toHaveLength(2);
  });
});
