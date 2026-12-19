import { stdout } from "node:process";
import type { CommandContext } from "../command.types.ts";
import { CONFIG_HELP_TEXT, CONFIG_SET_HELP_TEXT, SET_PROVIDER_USAGE } from "../help.ts";
import { isProviderName } from "../providers/defaults.ts";
import { saveDefaultProvider } from "../save-configuration.ts";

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
    key !== "provider" ||
    !isProviderName(value) ||
    unexpected.length > 0 ||
    values.provider !== undefined ||
    values.model !== undefined
  ) {
    throw new Error(`Usage: ${SET_PROVIDER_USAGE}`);
  }

  await saveDefaultProvider(value, signal);
  stdout.write(`${value}\n`);
}
