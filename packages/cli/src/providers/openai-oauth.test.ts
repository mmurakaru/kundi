import { createHash } from "node:crypto";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { describe, expect, it } from "vitest";
import {
  prepareOpenAIAuthorization,
  readOpenAICallback,
  requestOpenAITokens,
  validateOpenAIIdentity,
} from "./openai-oauth.ts";
import { interceptRequests } from "../../test/provider-test-fixtures.ts";

const REDIRECT_URI = "http://127.0.0.1:1455/auth/callback";
const HOST_IDENTIFIER = "urn:uuid:bbbaeeba-7900-4873-8256-b6ac022eca49";

describe("OpenAI OAuth", () => {
  it("uses dynamic registration, a loopback redirect, and a fresh PKCE challenge", () => {
    // Arrange
    const registration = prepareOpenAIAuthorization(REDIRECT_URI, HOST_IDENTIFIER);

    // Act
    const { authorizationUrl, nonce, state, verifier } = prepareOpenAIAuthorization(
      REDIRECT_URI,
      HOST_IDENTIFIER,
    );

    // Assert
    expect(authorizationUrl.origin + authorizationUrl.pathname).toBe(
      "https://auth.openai.com/api/accounts/authorize",
    );
    expect(Object.fromEntries(authorizationUrl.searchParams)).toEqual({
      agent_name_hint: "Kundi",
      client_id: "dynamic_agent_client",
      ext_agent_host_id: HOST_IDENTIFIER,
      redirect_uri: REDIRECT_URI,
      response_type: "code",
      resource: "https://api.openai.com/v1",
      scope: "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      nonce,
      state,
    });
    expect(state).not.toBe(registration.state);
    expect(nonce).not.toBe(registration.nonce);
    expect(verifier).not.toBe(registration.verifier);
  });

  it("rejects mismatched callbacks before returning an authorization code", () => {
    // Arrange
    const mismatch = new URLSearchParams({
      state: "wrong",
      code: "test-code",
      client_id: "oaiapp_test",
    });
    const differentClient = new URLSearchParams({
      state: "correct",
      code: "test-code",
      client_id: "oaiapp_other",
    });
    const denied = new URLSearchParams({ state: "correct", error: "access_denied" });
    const returning = new URLSearchParams({ state: "correct", code: "test-code" });

    // Act
    const readMismatch = () => readOpenAICallback(mismatch, "correct");
    const readDifferentClient = () => readOpenAICallback(differentClient, "correct", "oaiapp_test");
    const readDenied = () => readOpenAICallback(denied, "correct");

    const approved = readOpenAICallback(returning, "correct", "oaiapp_test");

    // Assert
    expect(readMismatch).toThrow("state did not match");
    expect(readDifferentClient).toThrow("different registration");
    expect(readDenied).toThrow("not authorized");
    expect(approved).toEqual({ clientIdentifier: "oaiapp_test", code: "test-code" });
  });

  it("rejects token responses without ChatGPT plan permission", async () => {
    // Arrange
    interceptRequests(() =>
      Response.json({
        access_token: "test-access",
        refresh_token: "test-refresh",
        id_token: "test-id",
        token_type: "Bearer",
        expires_in: 3600,
        scope: "openid profile email",
      }),
    );
    const grant = new URLSearchParams({
      grant_type: "authorization_code",
      client_id: "oaiapp_test",
    });

    // Act
    const response = requestOpenAITokens(grant, new AbortController().signal);

    // Assert
    await expect(response).rejects.toThrow("Allow Kundi to use your ChatGPT plan");
  });

  it("verifies the signed account identity, audience, and nonce with OpenAI's JWKS endpoint", async () => {
    // Arrange
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    const key = await exportJWK(publicKey);
    const requests = interceptRequests(() =>
      Response.json({ keys: [{ ...key, kid: "local-key" }] }),
    );
    const token = await new SignJWT({ nonce: "test-nonce" })
      .setProtectedHeader({ alg: "RS256", kid: "local-key" })
      .setIssuer("https://auth.openai.com")
      .setAudience("oaiapp_test")
      .setSubject("test-user")
      .setExpirationTime("1h")
      .sign(privateKey);

    // Act
    const identity = await validateOpenAIIdentity(token, "oaiapp_test", "test-nonce");

    // Assert
    expect(identity.sub).toBe("test-user");
    expect(requests[0]?.url).toBe("https://auth.openai.com/.well-known/jwks.json");
    await expect(validateOpenAIIdentity(token, "oaiapp_test", "wrong")).rejects.toThrow(
      "invalid account identity",
    );
    await expect(validateOpenAIIdentity(token, "oaiapp_wrong", "test-nonce")).rejects.toThrow(
      "aud",
    );
  });
});
