import { directoryLabel } from "../cli/src/directory-label.ts";
import { runTerminal } from "./src/tui.ts";

runTerminal({
  directoryLabel: () => directoryLabel(process.cwd()),
  model: "gpt-6.2-sol",
  effort: "medium",
  signal: new AbortController().signal,
  submit: async () => {},
});
