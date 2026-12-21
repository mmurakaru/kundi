import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { stdin, stderr } from "node:process";
import { createInterface } from "node:readline/promises";
import { z } from "zod";
import { browserSignIn } from "./browser-sign-in.ts";
import { kundiDirectory, readLocalFile, writeLocalFile } from "../local-files.ts";
import { withLocalLock } from "../local-lock.ts";
import { ACCESS_TOKEN_REFRESH_BUFFER_MILLISECONDS } from "./oauth-timing.ts";
import {
  openAIClientIdentifier,
  openAICredentials,
  prepareOpenAIAuthorization,
  readOpenAICallback,
  requestOpenAITokens,
  validateOpenAIIdentity,
} from "./openai-oauth.ts";

const registration = z.object({
  clientIdentifier: openAIClientIdentifier,
  subject: z.string().min(1),
  email: z.email().optional(),
  credentials: openAICredentials,
  expiresAt: z.number(),
  pendingRefresh: z.object({ credentials: openAICredentials, receivedAt: z.number() }).optional(),
});
const accountStore = z.object({
  hostIdentifier: z.string().startsWith("urn:uuid:"),
  activeClient: openAIClientIdentifier.optional(),
  pendingClient: openAIClientIdentifier.optional(),
  registrations: z.array(registration),
});

function openAICredentialDirectory(): string {
  return join(kundiDirectory("state"), "auth");
}

async function readAccounts() {
  const saved = await readLocalFile(join(openAICredentialDirectory(), "openai.json"));

  if (saved === undefined) return undefined;

  const parsed = z
    .string()
    .transform((content, context) => {
      try {
        return JSON.parse(content);
      } catch {
        context.addIssue({ code: "custom", message: "Invalid JSON" });

        return z.NEVER;
      }
    })
    .pipe(accountStore)
    .safeParse(saved);

  if (!parsed.success) throw new Error("Kundi could not read its OpenAI credentials.");

  return parsed.data;
}

function saveAccounts(accounts: z.infer<typeof accountStore>): Promise<void> {
  return writeLocalFile(join(openAICredentialDirectory(), "openai.json"), JSON.stringify(accounts));
}

async function chooseRegistration(accounts: z.infer<typeof accountStore>, signal: AbortSignal) {
  const active = accounts.registrations.find(
    (account) => account.clientIdentifier === accounts.activeClient,
  );

  if (accounts.registrations.length === 0 || !stdin.isTTY) return active;

  const prompt = createInterface({ input: stdin, output: stderr });

  try {
    for (const [index, account] of accounts.registrations.entries()) {
      const current = account === active ? " (active)" : "";
      const label = account.email
        ? `${account.email} (${account.clientIdentifier})`
        : account.clientIdentifier;

      stderr.write(`  ${index + 1}. ${label}${current}\n`);
    }

    stderr.write(
      accounts.pendingClient
        ? "  0. Finish adding a ChatGPT account\n"
        : "  0. Add a ChatGPT account\n",
    );
    const selection = await prompt.question("Choose a ChatGPT account [Enter for active]: ", {
      signal,
    });

    if (selection.trim() === "" && active) return active;

    if (selection.trim() === "0") return undefined;

    const account = accounts.registrations[Number(selection) - 1];

    if (!account) throw new Error("Choose an account from the list.");

    return account;
  } finally {
    prompt.close();
  }
}

async function authorizeAccount(
  hostIdentifier: string,
  signal: AbortSignal,
  issuedClient?: string,
  email?: string,
) {
  return browserSignIn((redirectUri) => {
    const saved = issuedClient ? { clientIdentifier: issuedClient, email } : undefined;
    const authorization = prepareOpenAIAuthorization(redirectUri, hostIdentifier, saved);

    return {
      authorizationUrl: authorization.authorizationUrl,
      readCallback(parameters) {
        return {
          ...authorization,
          ...readOpenAICallback(parameters, authorization.state, issuedClient),
        };
      },
    };
  }, signal);
}

async function exchangeAuthorization(
  authorization: Awaited<ReturnType<typeof authorizeAccount>>,
  signal: AbortSignal,
) {
  return requestOpenAITokens(
    new URLSearchParams({
      grant_type: "authorization_code",
      client_id: authorization.clientIdentifier,
      code: authorization.code,
      code_verifier: authorization.verifier,
      redirect_uri: authorization.redirectUri,
    }),
    signal,
  );
}

export async function signInWithOpenAI(signal: AbortSignal): Promise<void> {
  await withLocalLock(openAICredentialDirectory(), signal, async () => {
    const saved = await readAccounts();
    const accounts: z.infer<typeof accountStore> = saved ?? {
      hostIdentifier: `urn:uuid:${randomUUID()}`,
      registrations: [],
    };

    if (!saved) await saveAccounts(accounts);

    const selected = await chooseRegistration(accounts, signal);

    stderr.write("Continue with ChatGPT in your browser.\n");
    let authorization = await authorizeAccount(
      accounts.hostIdentifier,
      signal,
      selected?.clientIdentifier ?? accounts.pendingClient,
      selected?.email,
    );

    if (!selected) {
      accounts.pendingClient = authorization.clientIdentifier;
      await saveAccounts(accounts);
    }

    let credentials = await exchangeAuthorization(authorization, signal);

    if (!credentials) {
      authorization = await authorizeAccount(
        accounts.hostIdentifier,
        signal,
        authorization.clientIdentifier,
        selected?.email,
      );
      credentials = await exchangeAuthorization(authorization, signal);
    }

    if (!credentials)
      throw new Error("OpenAI rejected the sign-in code. Run kundi login openai again.");

    if (!credentials.id_token) throw new Error("OpenAI did not return a verifiable identity.");

    const identity = await validateOpenAIIdentity(
      credentials.id_token,
      authorization.clientIdentifier,
      authorization.nonce,
    );

    const existing = accounts.registrations.find(
      (account) => account.clientIdentifier === authorization.clientIdentifier,
    );

    if (existing && existing.subject !== identity.sub) {
      throw new Error("The signed-in ChatGPT account did not match the selected account.");
    }

    const record = {
      clientIdentifier: authorization.clientIdentifier,
      subject: identity.sub,
      email: identity.email,
      expiresAt: Date.now() + credentials.expires_in * 1000,
      credentials: { ...credentials, id_token: credentials.id_token },
    };
    const registrations = accounts.registrations.filter(
      (account) => account.clientIdentifier !== record.clientIdentifier,
    );

    await saveAccounts({
      ...accounts,
      activeClient: record.clientIdentifier,
      pendingClient: selected ? accounts.pendingClient : undefined,
      registrations: [...registrations, record],
    });
    stderr.write(`Active ChatGPT account ${record.email ?? record.clientIdentifier}\n`);
  });
}

export async function openAIAccessToken(signal: AbortSignal): Promise<string> {
  return withLocalLock(openAICredentialDirectory(), signal, async () => {
    signal.throwIfAborted();
    const accounts = await readAccounts();
    const active = accounts?.registrations.find(
      (account) => account.clientIdentifier === accounts.activeClient,
    );

    if (!accounts || !active) throw new Error("Run kundi login openai to connect ChatGPT.");

    if (
      !active.pendingRefresh &&
      active.expiresAt > Date.now() + ACCESS_TOKEN_REFRESH_BUFFER_MILLISECONDS
    ) {
      return active.credentials.access_token;
    }

    if (!active.pendingRefresh) {
      const credentials = await requestOpenAITokens(
        new URLSearchParams({
          grant_type: "refresh_token",
          client_id: active.clientIdentifier,
          refresh_token: active.credentials.refresh_token,
        }),
        signal,
        active.credentials.scope,
      );

      if (!credentials) throw new Error("ChatGPT sign-in expired. Run kundi login openai again.");

      const receivedAt = Date.now();

      if (!credentials.id_token) {
        active.credentials = { ...credentials, id_token: active.credentials.id_token };
        active.expiresAt = receivedAt + credentials.expires_in * 1000;
        await saveAccounts(accounts);

        return credentials.access_token;
      }

      active.pendingRefresh = {
        credentials: { ...credentials, id_token: credentials.id_token },
        receivedAt,
      };
      await saveAccounts(accounts);
    }

    const { credentials, receivedAt } = active.pendingRefresh;
    const identity = await validateOpenAIIdentity(
      credentials.id_token,
      active.clientIdentifier,
      undefined,
      receivedAt,
    );

    if (identity.sub !== active.subject) {
      throw new Error("The refreshed ChatGPT account did not match. Run kundi login openai again.");
    }

    active.credentials = credentials;
    active.email = identity.email ?? active.email;
    active.expiresAt = receivedAt + credentials.expires_in * 1000;
    active.pendingRefresh = undefined;
    await saveAccounts(accounts);

    return credentials.access_token;
  });
}
