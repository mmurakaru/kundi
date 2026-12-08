import { createHash, randomBytes } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { z } from "zod";
import { OAUTH_REQUEST_TIMEOUT_MILLISECONDS } from "./oauth-timing.ts";

export const OPENAI_RESOURCE = "https://api.openai.com/v1";

const OPENAI_OAUTH_ISSUER = "https://auth.openai.com";
const REGISTRATION_CLIENT = "dynamic_agent_client";
const CHATGPT_PLAN_SCOPE = "chatgpt.tokens.use.direct";
const OPENAI_OAUTH_SCOPES = `openid profile email offline_access resource.invoke ${CHATGPT_PLAN_SCOPE}`;
const TOKEN_ENDPOINT = new URL("/api/accounts/oauth/token", OPENAI_OAUTH_ISSUER);
const signingKeys = createRemoteJWKSet(new URL("/.well-known/jwks.json", OPENAI_OAUTH_ISSUER));
const nonempty = z.string().min(1);

export const openAIClientIdentifier = nonempty.refine((value) => value !== REGISTRATION_CLIENT);
export const openAICredentials = z.object({
  access_token: nonempty,
  refresh_token: nonempty,
  id_token: nonempty,
  token_type: z.string().regex(/^bearer$/i),
  expires_in: z.number().positive(),
  scope: nonempty,
});

export function prepareOpenAIAuthorization(
  redirectUri: string,
  hostIdentifier: string,
  registration?: { readonly clientIdentifier: string; readonly email?: string | undefined },
) {
  const state = randomBytes(32).toString("base64url");
  const nonce = randomBytes(32).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const authorizationUrl = new URL("/api/accounts/authorize", OPENAI_OAUTH_ISSUER);

  authorizationUrl.search = new URLSearchParams({
    client_id: registration?.clientIdentifier ?? REGISTRATION_CLIENT,
    ext_agent_host_id: hostIdentifier,
    response_type: "code",
    redirect_uri: redirectUri,
    scope: OPENAI_OAUTH_SCOPES,
    resource: OPENAI_RESOURCE,
    state,
    nonce,
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
  }).toString();

  if (!registration) authorizationUrl.searchParams.set("agent_name_hint", "Kundi");

  if (registration?.email) authorizationUrl.searchParams.set("login_hint", registration.email);

  return { authorizationUrl, nonce, redirectUri, state, verifier };
}

export function readOpenAICallback(
  parameters: URLSearchParams,
  state: string,
  issuedClient?: string,
) {
  if (parameters.get("state") !== state) throw new Error("OpenAI sign-in state did not match.");

  if (parameters.has("error")) throw new Error("OpenAI sign-in was not authorized.");

  const callbackClient = parameters.get("client_id");

  if (issuedClient && callbackClient !== null && callbackClient !== issuedClient) {
    throw new Error("OpenAI returned a different registration.");
  }

  return {
    code: nonempty.parse(parameters.get("code")),
    clientIdentifier: openAIClientIdentifier.parse(issuedClient ?? callbackClient),
  };
}

const tokenResponse = openAICredentials.partial({ id_token: true, scope: true });

export async function requestOpenAITokens(
  grant: URLSearchParams,
  signal: AbortSignal,
  previousScopes?: string,
) {
  grant.set("resource", OPENAI_RESOURCE);
  const response = await fetch(TOKEN_ENDPOINT, {
    method: "POST",
    body: grant,
    signal: AbortSignal.any([signal, AbortSignal.timeout(OAUTH_REQUEST_TIMEOUT_MILLISECONDS)]),
    redirect: "error",
  });

  if (!response.ok) {
    const failure = z
      .object({ error: z.string() })
      .safeParse(await response.json().catch(() => null));

    if (failure.success && failure.data.error === "invalid_grant") return undefined;

    throw new Error(`OpenAI token request failed (HTTP ${response.status}).`);
  }

  const tokens = tokenResponse.safeParse(await response.json());

  if (!tokens.success) throw new Error("OpenAI returned invalid credentials.");

  const scope = tokens.data.scope ?? previousScopes;

  if (!scope?.split(/\s+/).includes(CHATGPT_PLAN_SCOPE)) {
    throw new Error("Allow Kundi to use your ChatGPT plan during sign-in.");
  }

  return { ...tokens.data, scope };
}

export async function validateOpenAIIdentity(
  token: string,
  clientIdentifier: string,
  nonce?: string,
  receivedAt?: number,
) {
  const { payload } = await jwtVerify(token, signingKeys, {
    issuer: OPENAI_OAUTH_ISSUER,
    audience: clientIdentifier,
    requiredClaims: nonce ? ["exp", "sub", "nonce"] : ["exp", "sub"],
    currentDate: receivedAt === undefined ? new Date() : new Date(receivedAt),
  });
  const identity = z
    .object({ sub: nonempty, nonce: nonempty.optional(), email: z.email().optional() })
    .safeParse(payload);

  if (!identity.success || (nonce && identity.data.nonce !== nonce)) {
    throw new Error("OpenAI returned an invalid account identity.");
  }

  return identity.data;
}
