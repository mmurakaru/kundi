import type { DirectoryLabel } from "../src/terminal.types.ts";
import stringWidth from "fast-string-width";

import {
  BLACK_TEXT,
  promptColors,
  setCursorColor,
  textColor,
  WHITE_TEXT,
} from "../src/terminal-sequences.ts";
import { escapeTerminalControls, graphemes } from "../src/terminal-text.ts";

export function wrapText(text: string, width: number, cursor?: number) {
  return wrapLines(text, width, { cursor });
}

export function wrapPromptLines(text: string, width: number) {
  const visible = escapeTerminalControls(text.replaceAll("\r\n", "\n"));

  return wrapLines(visible, width, { words: true }).lines;
}

function wordBreak(line: string, remaining: number) {
  const space = line.lastIndexOf(" ");

  if (space <= 0 || !line.slice(0, space).trim()) return -1;

  return stringWidth(line.slice(space + 1)) <= remaining ? space : -1;
}

function wrapLines(
  text: string,
  width: number,
  { cursor, words }: { cursor?: number | undefined; words?: boolean },
) {
  if (text.length < width && /^[ -~]*$/.test(text))
    return { lines: [text], cursorRow: 0, cursorColumn: cursor ?? 0 };

  const lines: string[] = [];
  let line = "";
  let column = 0;
  let cursorRow = 0;
  let cursorColumn = 0;

  for (const { segment, index } of graphemes(text)) {
    const character =
      segment === "\r\n" ? "\n" : segment === "\t" ? "  " : escapeTerminalControls(segment);
    const cells = stringWidth(character);

    if (column + cells > width && character !== "\n") {
      if (words && character === " ") {
        if (index + 1 === text.length || text[index + 1] === "\n") continue;

        lines.push(line);
        line = "";
        column = 0;
        continue;
      }

      const split = words ? wordBreak(line, width - cells) : -1;

      lines.push(split < 0 ? line : line.slice(0, split));
      line = split < 0 ? "" : line.slice(split + 1);
      column = stringWidth(line);
    }

    if (index === cursor) {
      cursorRow = lines.length;
      cursorColumn = Math.min(column, width - 1);
    }

    if (character === "\n") {
      lines.push(line);
      line = "";
      column = 0;
    } else {
      line += character;
      column += cells;
    }
  }
  lines.push(line);

  if (cursor === text.length) {
    if (column === width) lines.push("");

    cursorRow = lines.length - 1;
    cursorColumn = column % width;
  }

  return { lines, cursorRow, cursorColumn };
}

export function footer(
  directory: DirectoryLabel,
  model: string,
  width: number,
  style: { start: string; end: string },
) {
  const label = escapeTerminalControls(model).replaceAll(/[\t\n]/g, " ");
  const path = escapeTerminalControls(directory.path).replaceAll(/[\t\n]/g, " ");
  const remaining = width - stringWidth(label) - 1;

  if (remaining < 2) return wrapText(label, width).lines[0] ?? "";

  const branch = escapeTerminalControls(directory.branch).replaceAll(/[\t\n]/g, " ");
  let left = branch ? path + " " + branch : path;

  if (stringWidth(left) > remaining) {
    let suffix = "";

    for (const { segment } of Array.from(graphemes(left)).toReversed()) {
      if (stringWidth(suffix) + stringWidth(segment) >= remaining) break;

      suffix = segment + suffix;
    }
    left = "…" + suffix;
  }

  const padding = " ".repeat(width - stringWidth(left) - stringWidth(label));

  if (!branch) return left + padding + label;

  const start = Math.max(0, left.length - branch.length);

  return left.slice(0, start) + style.start + left.slice(start) + style.end + padding + label;
}

export function terminalColors(red: string, green: string, blue: string) {
  const background = [red, green, blue].map(
    (channel) => Number.parseInt(channel, 16) / (16 ** channel.length - 1),
  );
  const [linearRed = 0, linearGreen = 0, linearBlue = 0] = background.map((level) => {
    return level <= 0.04045 ? level / 12.92 : ((level + 0.055) / 1.055) ** 2.4;
  });
  const dark = 0.2126 * linearRed + 0.7152 * linearGreen + 0.0722 * linearBlue < 0.179;

  const foreground = dark ? WHITE_TEXT : BLACK_TEXT;

  const blend = (opacity: number) =>
    background.map((level) => Math.round(255 * ((dark ? opacity : 0) + level * (1 - opacity))));

  return {
    prompt: promptColors(blend(dark ? 0.075 : 0.065), textColor(blend(0.38)), foreground),
    terminal: foreground + setCursorColor(dark ? "#f0eee9" : "#0f4c81"),
    dim: { start: textColor(blend(0.7)), end: foreground },
  };
}
