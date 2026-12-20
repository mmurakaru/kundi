import { directoryLabel } from "../cli/src/directory-label.ts";
import { providerDefaults } from "../cli/src/providers/defaults.ts";
import { runTerminal } from "./src/tui.ts";

runTerminal({
  directoryLabel: () => directoryLabel(process.cwd()),
  model: providerDefaults.openai.defaultModel,
  effort: providerDefaults.openai.effort,
  signal: new AbortController().signal,
  submit: async () => {},
});
