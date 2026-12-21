import { join } from "node:path";
import { stderr } from "node:process";
import { setTimeout as wait } from "node:timers/promises";
import { z } from "zod";
import { openSignInBrowser } from "./browser-sign-in.ts";
import { kundiDirectory, readLocalFile, writeLocalFile } from "../local-files.ts";
import { withLocalLock } from "../local-lock.ts";
import {
  ACCESS_TOKEN_REFRESH_BUFFER_MILLISECONDS,
  OAUTH_REQUEST_TIMEOUT_MILLISECONDS,
} from "./oauth-timing.ts";

const GROK_CLIENT_IDENTIFIER = "b1a00492-073a-47ea-816f-4c329264a828";
const GROK_OAUTH_ISSUER = "https://auth.x.ai";
export const GROK_DEVICE_AUTHORIZATION_ENDPOINT = `${GROK_OAUTH_ISSUER}/oauth2/device/code`;
export const GROK_TOKEN_ENDPOINT = `${GROK_OAUTH_ISSUER}/oauth2/token`;
const GROK_OAUTH_SCOPES = "openid profile email offline_access grok-cli:access api:access";
const DEFAULT_DEVICE_POLL_INTERVAL_SECONDS = 5;
const DEVICE_POLL_SLOWDOWN_MILLISECONDS = 5_000;
const nonempty = z.string().min(1);
const MAXIMUM_TIMER_DELAY = 2_147_483_647;
const lifetime = z
  .number()
  .positive()
  .max(Math.floor(MAXIMUM_TIMER_DELAY / 1000));
const verificationLink = z.url({ protocol: /^https$/ }).refine((value) => {
  const url = new URL(value);

  return !url.username && !url.password;
});
const deviceResponse = z.object({
  device_code: nonempty,
  user_code: z.string().regex(/^[a-z0-9-]+$/i),
  verification_uri: verificationLink,
  verification_uri_complete: verificationLink.optional(),
  expires_in: lifetime,
  interval: lifetime.optional(),
});
const tokenResponse = z.object({
  access_token: nonempty,
  refresh_token: nonempty.optional(),
  expires_in: lifetime.default(3600),
  token_type: z
    .string()
    .regex(/^bearer$/i)
    .optional(),
});
const storedSession = z.object({
  accessToken: nonempty,
  refreshToken: nonempty,
  expiresAt: z.number(),
});
const oauthError = z.object({ error: z.string(), interval: lifetime.optional() });

function xaiCredentialDirectory(): string {
  return join(kundiDirectory("state"), "auth");
}

async function postOAuthForm(endpoint: string, form: Record<string, string>, signal: AbortSignal) {
  return fetch(endpoint, {
    method: "POST",
    headers: { Accept: "application/json" },
    body: new URLSearchParams({ client_id: GROK_CLIENT_IDENTIFIER, ...form }),
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(OAUTH_REQUEST_TIMEOUT_MILLISECONDS)]),
  });
}

async function readXaiSession() {
  const saved = await readLocalFile(join(xaiCredentialDirectory(), "xai.json"));

  if (saved === undefined) return undefined;

  try {
    return storedSession.parse(JSON.parse(saved));
  } catch {
    throw new Error(
      "Kundi could not read its Grok credentials. Run kundi login xai to sign in again.",
    );
  }
}

async function readXaiTokens(
  response: Response,
  previousRefreshToken?: string,
): Promise<z.infer<typeof storedSession>> {
  const tokens = tokenResponse.safeParse(await response.json().catch(() => null));

  if (!tokens.success) throw new Error("Grok returned invalid OAuth credentials.");

  const refreshToken = tokens.data.refresh_token ?? previousRefreshToken;

  if (!refreshToken) throw new Error("Grok did not issue a refresh token.");

  return {
    accessToken: tokens.data.access_token,
    refreshToken,
    expiresAt: Date.now() + tokens.data.expires_in * 1000,
  };
}

function saveXaiSession(session: z.infer<typeof storedSession>): Promise<void> {
  return writeLocalFile(join(xaiCredentialDirectory(), "xai.json"), JSON.stringify(session));
}

async function pollDeviceAuthorization(
  device: z.infer<typeof deviceResponse>,
  signal: AbortSignal,
) {
  const deadline = AbortSignal.any([
    signal,
    AbortSignal.timeout(Math.ceil(device.expires_in * 1000)),
  ]);
  let interval = Math.ceil((device.interval ?? DEFAULT_DEVICE_POLL_INTERVAL_SECONDS) * 1000);

  try {
    while (!deadline.aborted) {
      await wait(interval, undefined, { signal: deadline });

      let response: Response;

      try {
        response = await postOAuthForm(
          GROK_TOKEN_ENDPOINT,
          {
            grant_type: "urn:ietf:params:oauth:grant-type:device_code",
            device_code: device.device_code,
          },
          deadline,
        );
      } catch (error) {
        if (deadline.aborted || !(error instanceof DOMException) || error.name !== "TimeoutError")
          throw error;

        interval = Math.min(interval * 2, MAXIMUM_TIMER_DELAY);
        continue;
      }

      if (response.ok) return await readXaiTokens(response);

      const failure = oauthError.safeParse(await response.json().catch(() => null));
      const code = failure.success ? failure.data.error : undefined;

      if (code === "authorization_pending") continue;

      if (failure.success && code === "slow_down") {
        interval = Math.min(
          MAXIMUM_TIMER_DELAY,
          Math.max(
            interval + DEVICE_POLL_SLOWDOWN_MILLISECONDS,
            Math.ceil((failure.data.interval ?? 0) * 1000),
          ),
        );
        continue;
      }

      if (code === "access_denied" || code === "authorization_denied")
        throw new Error("Grok sign-in was denied.");

      if (code === "expired_token") break;

      throw new Error(`Grok sign-in failed (HTTP ${response.status}).`);
    }
  } catch (error) {
    signal.throwIfAborted();

    if (!deadline.aborted) throw error;
  }

  signal.throwIfAborted();
  throw new Error("The Grok sign-in code expired. Run kundi login xai again.");
}

export async function signInWithXai(signal: AbortSignal): Promise<void> {
  const response = await postOAuthForm(
    GROK_DEVICE_AUTHORIZATION_ENDPOINT,
    { scope: GROK_OAUTH_SCOPES, referrer: "kundi" },
    signal,
  );

  if (!response.ok) {
    await response.body?.cancel();

    throw new Error(`Could not start Grok sign-in (HTTP ${response.status}).`);
  }

  const device = deviceResponse.safeParse(await response.json().catch(() => null));

  if (!device.success) throw new Error("Grok returned an invalid device authorization.");

  const verification = device.data;
  const verificationUrl = new URL(verification.verification_uri);

  stderr.write(`Open ${verificationUrl.href} and confirm code ${verification.user_code}.\n`);

  if (stderr.isTTY && !process.env["SSH_CONNECTION"] && !process.env["SSH_TTY"]) {
    openSignInBrowser(
      new URL(verification.verification_uri_complete ?? verification.verification_uri),
    );
  }

  const tokens = await pollDeviceAuthorization(verification, signal);

  await withLocalLock(xaiCredentialDirectory(), signal, async () => {
    signal.throwIfAborted();
    await saveXaiSession(tokens);
  });
}

export async function xaiAccessToken(signal: AbortSignal): Promise<string | undefined> {
  signal.throwIfAborted();
  const saved = await readXaiSession();

  if (!saved) return undefined;

  if (saved.expiresAt > Date.now() + ACCESS_TOKEN_REFRESH_BUFFER_MILLISECONDS)
    return saved.accessToken;

  return withLocalLock(xaiCredentialDirectory(), signal, async () => {
    signal.throwIfAborted();
    const session = await readXaiSession();

    if (!session) return undefined;

    if (session.expiresAt > Date.now() + ACCESS_TOKEN_REFRESH_BUFFER_MILLISECONDS)
      return session.accessToken;

    const response = await postOAuthForm(
      GROK_TOKEN_ENDPOINT,
      {
        grant_type: "refresh_token",
        refresh_token: session.refreshToken,
      },
      signal,
    );

    if (!response.ok) {
      const failure = oauthError.safeParse(await response.json().catch(() => null));

      if (failure.success && failure.data.error === "invalid_grant") {
        throw new Error("Grok sign-in expired. Run kundi login xai again.");
      }

      throw new Error(`Could not refresh the Grok session (HTTP ${response.status}).`);
    }

    const refreshed = await readXaiTokens(response, session.refreshToken);

    await saveXaiSession(refreshed);

    return refreshed.accessToken;
  });
}
