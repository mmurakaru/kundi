import { stdout } from "node:process";
import type { CommandContext } from "../command.types.ts";
import { RESUME_HELP_TEXT, RESUME_USAGE } from "../help.ts";
import type { SessionSelection } from "../local-agent-session.ts";
import { runProviderPrompt } from "../prompt.ts";

export async function run(context: CommandContext) {
  const { commandArguments, values, interactive } = context;

  if (values.help) {
    stdout.write(RESUME_HELP_TEXT);

    return;
  }

  const [first, second, ...extra] = commandArguments;
  const prompt = values.last ? first : second;

  if (
    extra.length ||
    (values.last && second !== undefined) ||
    (prompt === undefined ? !interactive : !prompt.trim())
  )
    throw new Error(`Usage: ${RESUME_USAGE}`);

  let selection: SessionSelection;

  if (values.last) selection = { kind: "last" };
  else if (first) selection = { kind: "resume", sessionId: first };
  else throw new Error(`Usage: ${RESUME_USAGE}`);

  if (prompt === undefined)
    return runProviderPrompt(context, { mode: "interactive", prompt }, selection);

  await runProviderPrompt(context, { mode: "once", prompt }, selection);
}
