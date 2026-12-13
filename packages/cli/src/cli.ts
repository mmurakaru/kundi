#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { findPackageJSON } from "node:module";
import { dirname, join } from "node:path";
import { stderr, stdin, stdout } from "node:process";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import type { AgentLoopResult } from "@kundi/agent";
import { runTracedAgentLoop } from "@kundi/agent/traced";
import type { AgentTraceRecord, TracedAgentLoopOptions } from "@kundi/agent/traced/types";
import { createToolRegistry, type ShellApproval } from "@kundi/tools";
import { z } from "zod";
import {
  CONFIG_HELP_TEXT,
  CONFIG_SET_HELP_TEXT,
  HELP_TEXT,
  MODELS_HELP_TEXT,
  MODELS_USAGE,
  RESUME_HELP_TEXT,
  RESUME_USAGE,
  SET_PROVIDER_USAGE,
  VERSION_HELP_TEXT,
} from "./help.ts";
import {
  type LocalAgentSession,
  type SessionSelection,
  withLocalAgentSession,
} from "./local-agent-session.ts";
import { kundiDirectory, readLocalFile, withLocalLock, writeLocalFile } from "./local-files.ts";
import { mockOptions, parseMockOptions, runMockCommand } from "./mock.ts";
import { providerName, providers } from "./providers/providers.ts";

const MAXIMUM_MODEL_CALLS = 8;

type CommandOptions = {
  readonly help?: boolean | undefined;
  readonly last?: boolean | undefined;
  readonly provider?: string | undefined;
  readonly model?: string | undefined;
};

const configuration = z.looseObject({
  provider: providerName.optional(),
  models: z
    .looseObject({ openai: z.string().min(1).optional(), xai: z.string().min(1).optional() })
    .optional(),
});
const configurationFile = join(kundiDirectory("config"), "config.json");
const versionManifest = z.object({ version: z.string().min(1) });

async function readConfiguration(): Promise<z.infer<typeof configuration>> {
  const saved = await readLocalFile(configurationFile);

  return saved === undefined ? {} : configuration.parse(JSON.parse(saved));
}

async function saveDefaultProvider(
  provider: z.infer<typeof providerName>,
  signal: AbortSignal,
): Promise<void> {
  await withLocalLock(dirname(configurationFile), async () => {
    signal.throwIfAborted();
    const saved = await readConfiguration();

    await writeLocalFile(configurationFile, JSON.stringify({ ...saved, provider }));
  });
}

async function configureProvider(
  commandArguments: readonly string[],
  options: CommandOptions,
  signal: AbortSignal,
): Promise<void> {
  const [operation, key, value, ...unexpected] = commandArguments;

  if (
    options.help ||
    (options.provider === undefined &&
      options.model === undefined &&
      (operation === undefined || (operation === "set" && key === undefined)))
  ) {
    stdout.write(operation === "set" ? CONFIG_SET_HELP_TEXT : CONFIG_HELP_TEXT);

    return;
  }

  const selected = providerName.safeParse(value);

  if (
    operation !== "set" ||
    key !== "provider" ||
    !selected.success ||
    unexpected.length > 0 ||
    options.provider !== undefined ||
    options.model !== undefined
  ) {
    throw new Error(`Usage: ${SET_PROVIDER_USAGE}`);
  }

  await saveDefaultProvider(selected.data, signal);
  stdout.write(`${selected.data}\n`);
}

function escapeTerminalControls(text: string): string {
  return text.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, (character) =>
    character === "\n" || character === "\t"
      ? character
      : `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

const approveShellCommand: ShellApproval = async ({ command, directory }, signal) => {
  const terminal = createInterface({ input: stdin, output: stderr });
  const closed = new AbortController();

  const closeApproval = () => closed.abort();

  const request = escapeTerminalControls(JSON.stringify({ directory, command }));

  terminal.once("close", closeApproval);
  terminal.on("SIGINT", interrupt);

  try {
    const answer = await terminal.question(`\nRun shell command? ${request} [y/N] `, {
      signal: AbortSignal.any([signal, closed.signal]),
    });

    return answer.trim().toLowerCase() === "y";
  } catch (error) {
    if (closed.signal.aborted && !signal.aborted) return false;

    throw error;
  } finally {
    terminal.removeListener("close", closeApproval);
    terminal.removeListener("SIGINT", interrupt);
    terminal.close();
  }
};

async function runPrompt(
  session: LocalAgentSession,
  prompt: string,
  model: TracedAgentLoopOptions["model"],
  tools: TracedAgentLoopOptions["tools"],
  signal: AbortSignal,
) {
  let trace: AgentTraceRecord | undefined;
  let wroteText = false;
  const loopResult = await runTracedAgentLoop({
    prompt,
    signal,
    maximumModelCalls: MAXIMUM_MODEL_CALLS,
    model,
    tools,
    sessionLog: session.log,
    publishTrace(record) {
      trace = record;
    },
    onText(text) {
      wroteText = true;
      stdout.write(stdout.isTTY ? escapeTerminalControls(text) : text);
    },
  }).finally(async () => {
    if (wroteText) stdout.write("\n");

    if (trace) await session.writeTrace(trace);
  });

  throwIfAgentRunStopped(loopResult, signal);
}

function throwIfAgentRunStopped(loopResult: AgentLoopResult, signal: AbortSignal): void {
  if (loopResult.kind === "failed") throw new Error(loopResult.message);

  if (loopResult.kind === "limit_reached") {
    throw new Error(
      loopResult.limit === "model_calls"
        ? "The agent reached its model call limit."
        : "The agent reached its output limit.",
    );
  }

  if (loopResult.kind === "cancelled") signal.throwIfAborted();
}

function parseCommandLine() {
  const { values, positionals, tokens } = parseArgs({
    options: {
      help: { type: "boolean", short: "h" },
      ...mockOptions,
      json: { type: "boolean" },
      model: { type: "string" },
      last: { type: "boolean" },
      provider: { type: "string" },
    },
    allowPositionals: true,
    tokens: true,
  });

  const [command, ...commandArguments] = positionals;
  const isCommand = tokens.find((token) => token.kind !== "option")?.kind === "positional";

  const scenarioOptions = parseMockOptions(
    command === "mock" && isCommand ? commandArguments[0] : undefined,
    values,
  );

  return { command, commandArguments, isCommand, values: { ...values, scenarioOptions } };
}

async function main(signal: AbortSignal): Promise<void> {
  const { command, commandArguments, isCommand, values } = parseCommandLine();

  if (command === "mock" && isCommand) {
    const { output, result } = await runMockCommand(commandArguments, values, signal);

    stdout.write(stdout.isTTY ? escapeTerminalControls(output) : output);

    if (result) throwIfAgentRunStopped(result, signal);

    return;
  }

  if (values.json) throw new Error("--json requires the mock command.");

  if (command === "resume" && isCommand) {
    await resumeSession(commandArguments, values, signal);

    return;
  }

  if (values.last) throw new Error(`Usage: ${RESUME_USAGE}`);

  if (command === "version" && isCommand) {
    showCliVersion(commandArguments, values);

    return;
  }

  if (command === "models" && isCommand) {
    await listModels(commandArguments, values, signal);

    return;
  }

  if (command === "config") {
    await configureProvider(commandArguments, values, signal);

    return;
  }

  if (values.help || command === undefined) {
    stdout.write(HELP_TEXT);

    return;
  }

  if (command === "login") {
    await loginProvider(commandArguments, values, signal);

    return;
  }

  if (!command.trim() || commandArguments.length)
    throw new Error("Pass the prompt as one quoted argument.");

  await runProviderPrompt(command, values, signal);
}

async function resumeSession(
  commandArguments: readonly string[],
  options: CommandOptions,
  signal: AbortSignal,
) {
  if (options.help) {
    stdout.write(RESUME_HELP_TEXT);

    return;
  }

  const [first, second, ...extra] = commandArguments;
  const prompt = options.last ? first : second;

  if (!first || !prompt?.trim() || extra.length || (options.last && second !== undefined))
    throw new Error(`Usage: ${RESUME_USAGE}`);

  const selection: SessionSelection = options.last
    ? { kind: "last" }
    : { kind: "resume", identifier: first };

  await runProviderPrompt(prompt, options, signal, selection);
}

async function listModels(
  commandArguments: readonly string[],
  values: CommandOptions,
  signal: AbortSignal,
): Promise<void> {
  if (values.help) {
    stdout.write(MODELS_HELP_TEXT);

    return;
  }

  if (commandArguments.length > 0 || values.model !== undefined)
    throw new Error(`Usage: ${MODELS_USAGE}`);

  const saved = await readConfiguration();
  const provider = providerName.parse(values.provider ?? saved.provider ?? "openai");
  const selected = providers[provider];
  const models = await selected.listModels(signal);
  const defaultModel = saved.models?.[provider] ?? selected.defaultModel;

  if (!models.length) throw new Error(`No models available for ${provider}.`);

  if (!models.includes(defaultModel)) {
    stderr.write(
      `Default model ${escapeTerminalControls(defaultModel)} is not listed by ${provider}.\n`,
    );
  }

  for (const model of models) {
    stdout.write(`${escapeTerminalControls(model)}${model === defaultModel ? " (default)" : ""}\n`);
  }
}

function showCliVersion(commandArguments: readonly string[], options: CommandOptions): void {
  if (options.help) {
    stdout.write(VERSION_HELP_TEXT);

    return;
  }

  if (
    commandArguments.length > 0 ||
    options.provider !== undefined ||
    options.model !== undefined
  ) {
    throw new Error("Usage: kundi version");
  }

  const manifestPath = findPackageJSON(import.meta.url);

  if (!manifestPath) throw new Error("Kundi package manifest was not found.");

  const { version } = versionManifest.parse(JSON.parse(readFileSync(manifestPath, "utf8")));

  stdout.write(`${version}\n`);
}

async function loginProvider(
  commandArguments: readonly string[],
  values: CommandOptions,
  signal: AbortSignal,
) {
  const [selectedProvider, ...extra] = commandArguments;

  if (extra.length > 0 || (selectedProvider && values.provider) || values.model)
    throw new Error("Usage: kundi login [openai|xai]");

  const saved = await readConfiguration();
  const provider = providerName.parse(
    values.provider ?? selectedProvider ?? saved.provider ?? "openai",
  );

  await providers[provider].login(signal);
  await saveDefaultProvider(provider, signal);
  stderr.write(`Selected provider ${provider}\n`);
}

async function runProviderPrompt(
  prompt: string,
  values: CommandOptions,
  signal: AbortSignal,
  selection?: SessionSelection,
) {
  const saved = await readConfiguration();
  const requestedProvider = providerName.optional().parse(values.provider);
  const defaultProvider = requestedProvider ?? saved.provider ?? "openai";
  const defaultModel = values.model ?? saved.models?.[defaultProvider];
  const origin = {
    provider: defaultProvider,
    model: defaultModel ?? providers[defaultProvider].defaultModel,
  };

  await withLocalAgentSession(selection ?? { kind: "new", origin }, async (session) => {
    const { provider } = session.header;

    if (requestedProvider && requestedProvider !== provider)
      throw new Error(`This session uses ${provider}. Cannot resume with ${requestedProvider}.`);

    const approval = stdin.isTTY && stderr.isTTY ? approveShellCommand : undefined;
    const tools = await createToolRegistry(process.cwd(), approval);
    const model = await providers[provider].model(
      selection ? (values.model ?? session.header.model) : defaultModel,
      signal,
      tools.definitions,
    );

    await runPrompt(session, prompt, model, tools, signal);
  });
}

const cancellation = new AbortController();

const interrupt = () => cancellation.abort(new Error("Interrupted."));

process.once("SIGINT", interrupt);

try {
  await main(cancellation.signal);
} catch (error) {
  stderr.write(`kundi: ${error instanceof Error ? error.message : "The command failed."}\n`);
  process.exitCode = cancellation.signal.aborted ? 130 : 1;
} finally {
  process.removeListener("SIGINT", interrupt);
}
