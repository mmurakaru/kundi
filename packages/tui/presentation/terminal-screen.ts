import stringWidth from "fast-string-width";
import type { TranscriptEntry } from "../src/terminal.types.ts";
import type { ScreenState } from "../src/terminal-state.ts";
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
  const maximum = Math.max(0, totalRows - height);
  const { scroll } = state;
  const following = scroll.position === scroll.maximum;
  const start = following ? maximum : Math.min(scroll.position, maximum);
  const end = start + height;
  const lines = history.slice(start, end);

  if (end > history.length) {
    const streamStart = Math.max(0, start - history.length);

    lines.push(...stream.slice(streamStart, end - history.length));
  }

  return { lines, scroll: { position: start, maximum, page: Math.max(1, height - 1) } };
}

function isText(entry: TranscriptEntry): entry is string {
  return typeof entry === "string";
}

function wrapEntry(entry: TranscriptEntry, width: number, style: ScreenState["dimStyle"]) {
  if (isText(entry)) return wrapText(entry, width).lines;

  if ("prompt" in entry) {
    const contentWidth = width - 1;
    const border = style.start + "▕" + style.end;

    return wrapText(entry.prompt, contentWidth).lines.map((line) => {
      const padding = " ".repeat(Math.max(0, contentWidth - stringWidth(line)));

      return line + padding + border;
    });
  }

  const path = entry.readPath.replaceAll("\n", "\\n").replaceAll("\t", "\\t");
  const prefix = "read ";
  const { lines } = wrapText(prefix + path, width);

  return lines.map((line, index) => {
    const start = index === 0 ? prefix.length : 0;

    return line.slice(0, start) + style.start + line.slice(start) + style.end;
  });
}

export function createRenderer() {
  let wrappedHistory: string[] = [];
  let wrappedEntries = 0;
  let historyWidth = 0;

  let historyColor = "";

  function wrapHistory({ history, dimStyle }: ScreenState, width: number) {
    if (historyWidth !== width || historyColor !== dimStyle.start) {
      historyColor = dimStyle.start;
      historyWidth = width;
      wrappedHistory = [];
      wrappedEntries = 0;
    }

    for (const entry of history.slice(wrappedEntries)) {
      for (const line of wrapEntry(entry, width, dimStyle)) wrappedHistory.push(line);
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
    const history = wrapHistory(state, width);
    const transcript = visibleTranscript(state, history, width, top);

    for (const [row, line] of transcript.lines.entries()) frame[row] = line;
    for (const [row, line] of input.lines.entries()) frame[top + row] = line;

    const model = state.effort ? `${state.model} / ${state.effort}` : state.model;

    frame[rows - 1] = footer(state.directory, model, width, state.dimStyle);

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
