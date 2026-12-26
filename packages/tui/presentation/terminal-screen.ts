import stringWidth from "fast-string-width";
import { placePromptRow, type PromptRow } from "../src/terminal-graphics.ts";
import type { TranscriptEntry } from "../src/terminal.types.ts";
import type { ScreenState } from "../src/terminal-state.ts";
import { escapeTerminalControls } from "../src/terminal-text.ts";
import { footer, wrapPromptLines, wrapText } from "./terminal-layout.ts";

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

type TranscriptRow = string | PromptRow;

function visibleTranscript(
  state: ScreenState,
  history: TranscriptRow[],
  width: number,
  height: number,
) {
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

function isText(entry: TranscriptEntry | PromptRow): entry is string {
  return typeof entry === "string";
}

function wrapPrompt(prompt: string, width: number, state: ScreenState): TranscriptRow[] {
  const style = state.promptStyle;
  const lines = wrapPromptLines(prompt, Math.floor(width * 0.7) - 4);
  const contentWidth = lines.reduce((longest, line) => Math.max(longest, stringWidth(line)), 0);
  const bubbleWidth = contentWidth + 4;
  const offset = state.promptAlignment === "right" ? width - bubbleWidth : 0;
  const indent = " ".repeat(offset);
  const padded = lines.map((line) => line + " ".repeat(contentWidth - stringWidth(line)));

  if (state.graphics) {
    return [
      { side: "top", offset, width: bubbleWidth },
      ...padded.map((line) => ({ offset, width: bubbleWidth, text: indent + "  " + line + "  " })),
      { side: "bottom", offset, width: bubbleWidth },
    ];
  }

  const outline = indent + style.outline;
  const rule = "─".repeat(contentWidth + 2);
  const left = outline + "│" + style.reset + " ";
  const right = " " + style.outline + "│" + style.reset;

  return [
    outline + "╭" + rule + "╮" + style.reset,
    ...padded.map((line) => left + line + right),
    outline + "╰" + rule + "╯" + style.reset,
  ];
}

function wrapEntry(entry: TranscriptEntry, width: number, state: ScreenState) {
  if (isText(entry)) return wrapText(entry, width).lines;

  if ("prompt" in entry) return wrapPrompt(entry.prompt, width, state);

  const style = state.dimStyle;
  const [prefix, value] =
    "readPath" in entry ? ["read ", entry.readPath] : ["web_search ", entry.searchQuery];
  const detail = value.replaceAll("\n", "\\n").replaceAll("\t", "\\t");
  const { lines } = wrapText(prefix + detail, width);

  return lines.map((line, index) => {
    const start = index === 0 ? prefix.length : 0;

    return line.slice(0, start) + style.start + line.slice(start) + style.end;
  });
}

export function createRenderer() {
  const searchRows = new Map<string, { row: number; query: string }>();
  let wrappedHistory: TranscriptRow[] = [];
  let wrappedEntries = 0;
  let historyWidth = 0;

  let historyColor = "";
  let historyStyle = "";

  function wrapHistory(state: ScreenState, width: number) {
    const { history, dimStyle, promptStyle } = state;

    const style = state.promptAlignment + (state.graphics ? "graphics" : promptStyle.outline);

    if (historyWidth !== width || historyColor !== dimStyle.start || historyStyle !== style) {
      historyStyle = style;
      historyColor = dimStyle.start;
      historyWidth = width;
      searchRows.clear();
      wrappedHistory = [];
      wrappedEntries = 0;
    }

    for (const entry of history.slice(wrappedEntries)) {
      for (const line of wrapEntry(entry, width, state)) wrappedHistory.push(line);

      if (!isText(entry) && "searchQuery" in entry)
        searchRows.set(entry.callId, { row: wrappedHistory.length - 1, query: entry.searchQuery });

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

    const { callId, message } = state.progress;
    const search = searchRows.get(callId);

    if (message && search && !message.endsWith(search.query)) {
      const index = search.row - transcript.scroll.position;
      const line = transcript.lines[index];
      const suffix = " · " + escapeTerminalControls(message);

      if (line && isText(line) && stringWidth(line + suffix) <= width)
        transcript.lines[index] = line + state.dimStyle.start + suffix + state.dimStyle.end;
    }

    let placements = "";

    for (const [row, line] of transcript.lines.entries()) {
      if (isText(line)) frame[row] = line;
      else {
        if ("text" in line) frame[row] = line.text;

        placements += placePromptRow(line, row + 1, margin);
      }
    }
    for (const [row, line] of input.lines.entries()) frame[top + row] = line;

    const model = state.effort ? `${state.model} / ${state.effort}` : state.model;

    frame[rows - 1] = footer(state.directory, model, width, state.dimStyle);

    return {
      scroll: transcript.scroll,
      approvalVisible: input.approvalVisible,
      frame,
      placements,
      margin,
      top,
      cursorRow: input.cursorRow,
      cursorColumn: input.cursorColumn,
    };
  };
}
