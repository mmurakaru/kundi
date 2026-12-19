import { stderr } from "node:process";
import type { CommandContext } from "../command.types.ts";
import { readConfiguration } from "../configuration.ts";
import { parseProviderName } from "../providers/defaults.ts";
import { providers } from "../providers/providers.ts";
import { saveDefaultProvider } from "../save-configuration.ts";

export async function run({ commandArguments, values, signal }: CommandContext) {
  const [selectedProvider, ...extra] = commandArguments;

  if (extra.length > 0 || (selectedProvider && values.provider) || values.model)
    throw new Error("Usage: kundi login [openai|xai]");

  const saved = await readConfiguration();
  const provider = parseProviderName(
    values.provider ?? selectedProvider ?? saved.provider ?? "openai",
  );

  await providers[provider].login(signal);
  await saveDefaultProvider(provider, signal);
  stderr.write(`Selected provider ${provider}\n`);
}
