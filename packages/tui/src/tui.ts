import * as presentation from "../presentation/terminal-screen.ts";
import { startTerminal } from "./terminal.ts";
import type { TerminalOptions } from "./terminal.types.ts";

export { escapeTerminalControls } from "./terminal-text.ts";
export type { TerminalOptions, TerminalTurn, TranscriptEntry } from "./terminal.types.ts";

export function runTerminal(options: TerminalOptions) {
  return startTerminal(options, presentation);
}
