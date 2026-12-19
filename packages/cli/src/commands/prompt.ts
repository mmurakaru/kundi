import { stdout } from "node:process";
import type { CommandContext } from "../command.types.ts";
import { PROMPT_USAGE } from "../help.ts";
import { runProviderPrompt } from "../prompt.ts";

export async function run(context: CommandContext) {
  if (context.values.help) {
    stdout.write(`Print the answer and exit.\n\nUsage:\n  ${PROMPT_USAGE}\n`);

    return;
  }

  const [prompt, ...extra] = context.commandArguments;

  if (!prompt?.trim() || extra.length) throw new Error(`Usage: ${PROMPT_USAGE}`);

  await runProviderPrompt(context, { mode: "once", prompt });
}
