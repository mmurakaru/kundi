import type { DirectoryLabel, TerminalOptions, TranscriptEntry } from "./terminal.types.ts";
import { createPromptGraphics } from "./terminal-graphics.ts";
import { emptyPrompt } from "./terminal-editor.ts";
import type { createRenderer } from "../presentation/terminal-screen.ts";
import {
  CLEAR_LINE,
  CLEAR_SCREEN,
  DIM_TEXT,
  NORMAL_INTENSITY,
  CURSOR_HOME,
  HIDE_CURSOR,
  moveCursor,
  promptColors,
  RESET_ATTRIBUTES,
  SHOW_CURSOR,
} from "./terminal-sequences.ts";

export type ScreenState = ReturnType<typeof createScreenState>;

export function createScreenState(
  directory: DirectoryLabel,
  model: string,
  effort?: string,
  history: TranscriptEntry[] = [],
  promptAlignment: TerminalOptions["promptAlignment"] = "right",
) {
  return {
    directory,
    graphics: false,
    promptAlignment,
    promptStyle: promptColors([48, 48, 48], DIM_TEXT, RESET_ATTRIBUTES),
    dimStyle: { start: DIM_TEXT, end: NORMAL_INTENSITY },
    model,
    effort,
    history: [...history],
    prompt: emptyPrompt,
    streaming: "",
    progress: { callId: "", message: "" },
    approval: "",
    approvalVisible: false,
    scroll: { position: 0, maximum: 0, page: 1 },
  };
}

export function createScreenWriter(state: ScreenState) {
  const graphics = createPromptGraphics();
  let previous: string[] = [];
  let previousColumns = 0;

  function writeFrame(
    render: ReturnType<typeof createRenderer>,
    columns: number,
    rows: number,
    repaint = false,
  ) {
    state.approvalVisible = false;

    if (repaint || previousColumns !== columns) previous = [];

    previousColumns = columns;

    if (columns < 12 || rows < 6) {
      previous = [];

      return graphics.clear() + HIDE_CURSOR + CURSOR_HOME + CLEAR_SCREEN;
    }

    const { frame, placements, margin, top, cursorRow, cursorColumn, scroll, approvalVisible } =
      render(state, columns, rows);

    state.scroll = scroll;
    state.approvalVisible = approvalVisible;
    let output = HIDE_CURSOR;

    if (previous.length !== rows) output += graphics.clear() + CLEAR_SCREEN;

    for (const [index, line] of frame.entries()) {
      if (previous.length !== rows || previous[index] !== line)
        output += moveCursor(index + 1, margin + 1) + CLEAR_LINE + line;
    }
    previous = frame;
    output += graphics.draw(placements, state.promptStyle.channels);

    if (!state.approval)
      output += moveCursor(top + cursorRow + 1, margin + cursorColumn + 1) + SHOW_CURSOR;

    return output;
  }

  return { writeFrame, clear: graphics.clear };
}
