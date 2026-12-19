import { stdout } from "node:process";
import { escapeTerminalControls } from "@kundi/tui";
import { throwIfAgentRunStopped } from "../agent-result.ts";
import type { CommandContext } from "../command.types.ts";
import { parseMockOptions, runMockCommand } from "../mock.ts";

export { parseMockOptions };

export async function run({ commandArguments, values, signal }: CommandContext) {
  const scenarioOptions = parseMockOptions(commandArguments[0], values);
  const { output, result } = await runMockCommand(
    commandArguments,
    { ...values, scenarioOptions },
    signal,
  );

  stdout.write(stdout.isTTY ? escapeTerminalControls(output) : output);

  if (result) throwIfAgentRunStopped(result, signal);
}
