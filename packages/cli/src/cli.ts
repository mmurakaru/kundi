#!/usr/bin/env node
import { dirname, join } from "node:path";
import { stdin, stderr, stdout } from "node:process";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { runTracedAgentLoop } from "@kundi/agent/traced";
import type { AgentTraceRecord, TracedAgentLoopOptions } from "@kundi/agent/traced/types";
import { z } from "zod";
import { createLocalAgentSession } from "./local-agent-session.ts";
import { kundiDirectory, readLocalFile, withLocalLock, writeLocalFile } from "./local-files.ts";
import { providerName, providers } from "./providers/providers.ts";
import { createToolRegistry, type ShellApproval } from "@kundi/tools";

const MAXIMUM_MODEL_CALLS = 8;

const configuration = z.looseObject({
  provider: providerName.optional(),
  models: z
    .looseObject({ openai: z.string().min(1).optional(), xai: z.string().min(1).optional() })
    .optional(),
});
const configurationFile = join(kundiDirectory("config"), "config.json");
const SET_PROVIDER_USAGE = "kundi config set provider <openai|xai>";
const HELP_TEXT = `Usage
  kundi [--provider <openai|xai>] [--model <model>] "prompt"
  kundi login [openai|xai]
  ${SET_PROVIDER_USAGE}

Commands
  login                Sign in and set the default provider
  config set provider  Set the default provider

Options
  -h, --help           Show this help
  --provider           Choose a provider for one prompt
  --model              Choose a model for one prompt
`;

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
  arguments_: readonly string[],
  options: { readonly provider?: string | undefined; readonly model?: string | undefined },
  signal: AbortSignal,
): Promise<void> {
  const [operation, key, value, ...unexpected] = arguments_;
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
  prompt: string,
  model: TracedAgentLoopOptions["model"],
  tools: TracedAgentLoopOptions["tools"],
  signal: AbortSignal,
) {
  const session = await createLocalAgentSession();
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

async function main(signal: AbortSignal): Promise<void> {
  const { values, positionals } = parseArgs({
    options: {
      help: { type: "boolean", short: "h" },
      model: { type: "string" },
      provider: { type: "string" },
    },
    allowPositionals: true,
  });

  if (values.help || positionals.length === 0) {
    stdout.write(HELP_TEXT);

    return;
  }

  const [command, ...arguments_] = positionals;

  if (command === "config") {
    await configureProvider(arguments_, values, signal);

    return;
  }

  const [selectedProvider, ...extra] = arguments_;
  const saved = await readConfiguration();
  const selected = values.provider ?? (command === "login" ? selectedProvider : undefined);
  const provider =
    selected === undefined ? (saved.provider ?? "openai") : providerName.parse(selected);

  if (command === "login") {
    if (extra.length > 0 || (selectedProvider && values.provider) || values.model) {
      throw new Error("Usage: kundi login [openai|xai]");
    }

    await providers[provider].login(signal);
    await saveDefaultProvider(provider, signal);
    stderr.write(`Selected provider ${provider}\n`);

    return;
  }

  if (!command?.trim() || selectedProvider !== undefined)
    throw new Error("Pass the prompt as one quoted argument.");

  const approval = stdin.isTTY && stderr.isTTY ? approveShellCommand : undefined;
  const tools = await createToolRegistry(process.cwd(), approval);
  const model = await providers[provider].model(
    values.model ?? saved.models?.[provider],
    signal,
    tools.definitions,
  );

  await runPrompt(command, model, tools, signal);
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
