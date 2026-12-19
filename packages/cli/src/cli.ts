#!/usr/bin/env node
import { stderr, stdin, stdout } from "node:process";
import { parseArgs } from "node:util";
import { HELP_TEXT, RESUME_USAGE } from "./help.ts";
import { mockOptions } from "./mock-options.ts";
import { runProviderPrompt } from "./prompt.ts";

const commands = {
  config: () => import("./commands/config.ts"),
  login: () => import("./commands/login.ts"),
  mock: () => import("./commands/mock.ts"),
  models: () => import("./commands/models.ts"),
  prompt: () => import("./commands/prompt.ts"),
  resume: () => import("./commands/resume.ts"),
  version: () => import("./commands/version.ts"),
};

async function parseCommandLine() {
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

  const name = isCommand || command === "config" || command === "login" ? command : undefined;

  if (name !== "mock" && Object.keys(values).some((option) => Object.hasOwn(mockOptions, option))) {
    const { parseMockOptions } = await commands.mock();

    parseMockOptions(undefined, values);
  }

  if (name !== "mock" && values.json) throw new Error("--json requires the mock command.");

  if (name !== "mock" && name !== "resume" && values.last)
    throw new Error(`Usage: ${RESUME_USAGE}`);

  return { command, commandArguments, name, values };
}

function isKnownCommand(name: string | undefined): name is keyof typeof commands {
  return name !== undefined && Object.hasOwn(commands, name);
}

async function main(signal: AbortSignal): Promise<void> {
  const { command, commandArguments, name, values } = await parseCommandLine();
  const interactive = Boolean(stdin.isTTY && stdout.isTTY && process.env["TERM"] !== "dumb");
  const context = { commandArguments, values, signal, interrupt, interactive };

  if (isKnownCommand(name) && !(name === "login" && values.help)) {
    const { run } = await commands[name]();

    return run(context);
  }

  if (values.help || (command === undefined && !interactive)) {
    stdout.write(HELP_TEXT);

    return;
  }

  if (command !== undefined && (!command.trim() || commandArguments.length))
    throw new Error("Pass the prompt as one quoted argument.");

  if (!interactive && command !== undefined)
    return runProviderPrompt(context, { mode: "once", prompt: command });

  await runProviderPrompt(context, { mode: "interactive", prompt: command });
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
