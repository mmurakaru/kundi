/// <reference lib="esnext.disposable" preserve="true" />
import { realpath, stat } from "node:fs/promises";
import { runTracedAgentLoop } from "@kundi/agent/traced";
import { createToolRegistry } from "@kundi/tools";
import { throwIfAgentRunStopped } from "./agent-result.ts";
import { readConfiguration, type Configuration } from "./configuration.ts";
import { withLocalAgentSession, type LocalAgentSession } from "./local-agent-session.ts";
import { parseProviderName, providerDefaults } from "./providers/defaults.ts";
import { providers } from "./providers/providers.ts";
import { checkProvider } from "./session-history.ts";

export type CreateAgentOptions = {
  provider?: "openai" | "xai";
  model?: string;
  cwd?: string;
  sessionId?: string;
  onProgress?: (message: string) => void;
  onText?: (text: string) => void;
  approveShell?: (
    request: { readonly command: string; readonly directory: string },
    signal: AbortSignal,
  ) => Promise<boolean>;
};

export type Agent = {
  readonly sessionId: string;
  readonly provider: "openai" | "xai";
  readonly model: string;
  prompt(text: string, options?: { signal?: AbortSignal }): Promise<string>;
  [Symbol.dispose](): void;
};

async function openSession(options: CreateAgentOptions, directory: string, saved: Configuration) {
  async function readHeader({ header }: LocalAgentSession) {
    checkProvider(header.provider, options.provider);

    return header;
  }

  if (options.sessionId !== undefined)
    return withLocalAgentSession(
      { kind: "resume", sessionId: options.sessionId },
      readHeader,
      directory,
    );

  const provider = parseProviderName(options.provider ?? saved.provider ?? "openai");
  const model =
    options.model ?? saved.models?.[provider] ?? providerDefaults[provider].defaultModel;

  return withLocalAgentSession({ kind: "new", origin: { provider, model } }, readHeader, directory);
}

export async function createAgent(options: CreateAgentOptions = {}): Promise<Agent> {
  const directory = await realpath(options.cwd ?? process.cwd());

  if (!(await stat(directory)).isDirectory()) throw new Error("Expected a working directory.");

  const saved = await readConfiguration();
  const header = await openSession(options, directory, saved);
  const { sessionId, provider } = header;
  const model = options.model ?? header.model;
  const lifetime = new AbortController();
  const tools = await createToolRegistry(directory, {
    approveShell: options.approveShell,
    webSearch: { provider: saved.search, onProgress: options.onProgress },
  });
  const onText = options.onText ?? (() => {});

  async function prompt(text: string, request: { signal?: AbortSignal } = {}) {
    const signal = request.signal
      ? AbortSignal.any([lifetime.signal, request.signal])
      : lifetime.signal;

    signal.throwIfAborted();

    return withLocalAgentSession(
      { kind: "resume", sessionId },
      async (session) => {
        signal.throwIfAborted();
        const result = await runTracedAgentLoop({
          prompt: text,
          signal,
          model: await providers[provider].model(model, signal, tools.definitions),
          tools,
          sessionLog: session.log,
          publishTrace: session.writeTrace,
          onText,
        });

        throwIfAgentRunStopped(result, signal);
        const answer = (await session.log.readMessages()).at(-1);

        if (answer?.role !== "assistant") throw new Error("Missing assistant response.");

        return answer.text;
      },
      directory,
      signal,
    );
  }

  return { sessionId, provider, model, prompt, [Symbol.dispose]: () => lifetime.abort() };
}
