import type { ScreenState } from "./terminal-state.ts";
import { footer, wrapText } from "./terminal-layout.ts";

export { terminalColors } from "./terminal-layout.ts";

function layoutInput(state: ScreenState, width: number, height: number) {
  if (state.approval) {
    const approval = wrapText(state.approval, width).lines;

    const approvalVisible = approval.length <= height;
    const lines = approvalVisible
      ? approval
      : wrapText("Resize to review. Esc denies.", width).lines.slice(0, height);

    return { lines, cursorRow: 0, cursorColumn: 0, approvalVisible };
  }

  const { text, cursor } = state.prompt;
  const prompt = wrapText(text, width, cursor);

  const firstRow = Math.max(0, prompt.cursorRow - height + 1);

  return {
    approvalVisible: false,
    lines: prompt.lines.slice(firstRow, firstRow + height),
    cursorRow: prompt.cursorRow - firstRow,
    cursorColumn: prompt.cursorColumn,
  };
}

function visibleTranscript(state: ScreenState, history: string[], width: number, height: number) {
  const stream = state.streaming ? wrapText(state.streaming, width).lines : [];
  const totalRows = history.length + stream.length;
  const maximumScroll = Math.max(0, totalRows - height);

  const scroll = Math.min(maximumScroll, Math.max(0, state.scroll));

  const end = totalRows - scroll;
  const start = Math.max(0, end - height);
  const lines = history.slice(start, end);

  if (end > history.length) {
    const streamStart = Math.max(0, start - history.length);

    lines.push(...stream.slice(streamStart, end - history.length));
  }

  return { lines, scroll };
}

export function createRenderer() {
  let wrappedHistory: string[] = [];
  let wrappedEntries = 0;
  let historyWidth = 0;

  function wrapHistory(history: string[], width: number) {
    if (historyWidth !== width) {
      historyWidth = width;
      wrappedHistory = [];
      wrappedEntries = 0;
    }

    for (const entry of history.slice(wrappedEntries)) {
      for (const line of wrapText(entry, width).lines) wrappedHistory.push(line);
      wrappedHistory.push("");
    }
    wrappedEntries = history.length;

    return wrappedHistory;
  }

  return function render(state: ScreenState, columns: number, rows: number) {
    const margin = columns >= 60 ? 2 : 1;
    const width = columns - 2 * margin;
    const frame = Array<string>(rows).fill("");
    const inputHeight = rows - 2;
    const input = layoutInput(state, width, inputHeight);
    const top = inputHeight - input.lines.length;
    const history = wrapHistory(state.history, width);
    const transcript = visibleTranscript(state, history, width, top);

    for (const [row, line] of transcript.lines.entries()) frame[row] = line;
    for (const [row, line] of input.lines.entries()) frame[top + row] = line;

    const model = state.effort ? `${state.model} / ${state.effort}` : state.model;

    frame[rows - 1] = footer(state.directory, model, width, state.branchStyle);

    return {
      scroll: transcript.scroll,
      approvalVisible: input.approvalVisible,
      frame,
      margin,
      top,
      cursorRow: input.cursorRow,
      cursorColumn: input.cursorColumn,
    };
  };
}
