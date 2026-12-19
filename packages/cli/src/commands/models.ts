import { stderr, stdout } from "node:process";
import { escapeTerminalControls } from "@kundi/tui";
import type { CommandContext } from "../command.types.ts";
import { readConfiguration } from "../configuration.ts";
import { MODELS_HELP_TEXT, MODELS_USAGE } from "../help.ts";
import { parseProviderName } from "../providers/defaults.ts";
import { providers } from "../providers/providers.ts";

export async function run({ commandArguments, values, signal }: CommandContext) {
  if (values.help) {
    stdout.write(MODELS_HELP_TEXT);

    return;
  }

  if (commandArguments.length > 0 || values.model !== undefined)
    throw new Error(`Usage: ${MODELS_USAGE}`);

  const saved = await readConfiguration();
  const provider = parseProviderName(values.provider ?? saved.provider ?? "openai");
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
