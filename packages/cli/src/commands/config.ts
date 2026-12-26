import { stdout } from "node:process";
import type { CommandContext } from "../command.types.ts";
import { isPromptAlignment, isSearchProvider } from "../configuration.ts";
import { CONFIG_HELP_TEXT, CONFIG_SET_HELP_TEXT, CONFIG_SET_USAGE } from "../help.ts";
import { isProviderName } from "../providers/defaults.ts";
import { saveConfiguration } from "../save-configuration.ts";

export async function run({ commandArguments, values, signal }: CommandContext) {
  const [operation, key, value, ...unexpected] = commandArguments;

  if (
    values.help ||
    (values.provider === undefined &&
      values.model === undefined &&
      (operation === undefined || (operation === "set" && key === undefined)))
  ) {
    stdout.write(operation === "set" ? CONFIG_SET_HELP_TEXT : CONFIG_HELP_TEXT);

    return;
  }

  if (
    operation !== "set" ||
    unexpected.length > 0 ||
    values.provider !== undefined ||
    values.model !== undefined
  ) {
    throw new Error(`Usage: ${CONFIG_SET_USAGE}`);
  }

  if (key === "provider" && isProviderName(value)) {
    await saveConfiguration({ provider: value }, signal);
  } else if (key === "search" && isSearchProvider(value)) {
    await saveConfiguration({ search: value }, signal);
  } else if (key === "prompt-alignment" && isPromptAlignment(value)) {
    await saveConfiguration({ promptAlignment: value }, signal);
  } else {
    throw new Error(`Usage: ${CONFIG_SET_USAGE}`);
  }

  stdout.write(`${value}\n`);
}
