export const ESCAPE = "\x1b";
export const BELL = "\x07";
export const STRING_TERMINATOR = "\x1b\\";

export const HIDE_CURSOR = "\x1b[?25l";
export const SHOW_CURSOR = "\x1b[?25h";
export const CURSOR_HOME = "\x1b[H";
export const CLEAR_SCREEN = "\x1b[2J";
export const CLEAR_LINE = "\x1b[2K";

export function moveCursor(row: number, column: number) {
  return "\x1b[" + row + ";" + column + "H";
}

const ENTER_ALTERNATE_SCREEN = "\x1b[?1049h";
const LEAVE_ALTERNATE_SCREEN = "\x1b[?1049l";
const SAVE_ALTERNATE_SCROLL = "\x1b[?1007s";
const ENABLE_ALTERNATE_SCROLL = "\x1b[?1007h";
const RESTORE_ALTERNATE_SCROLL = "\x1b[?1007r";
const ENABLE_BRACKETED_PASTE = "\x1b[?2004h";
const DISABLE_BRACKETED_PASTE = "\x1b[?2004l";
const BLINKING_CURSOR_BAR = "\x1b[5 q";
const RESET_CURSOR_STYLE = "\x1b[0 q";
export const RESET_ATTRIBUTES = "\x1b[0m";

export const ENTER_SCREEN =
  ENTER_ALTERNATE_SCREEN +
  SAVE_ALTERNATE_SCROLL +
  ENABLE_ALTERNATE_SCROLL +
  ENABLE_BRACKETED_PASTE +
  BLINKING_CURSOR_BAR +
  RESET_ATTRIBUTES;
export const LEAVE_SCREEN =
  RESET_ATTRIBUTES +
  RESET_CURSOR_STYLE +
  SHOW_CURSOR +
  DISABLE_BRACKETED_PASTE +
  RESTORE_ALTERNATE_SCROLL +
  LEAVE_ALTERNATE_SCREEN;

export const PASTE_START = "\x1b[200~";
export const PASTE_END = "\x1b[201~";
export const KITTY_SHIFT_ENTER = "\x1b[13;2u";
export const XTERM_SHIFT_ENTER = "\x1b[27;2;13~";

export const BACKGROUND_PREFIX = "\x1b]11;";
export const QUERY_BACKGROUND = BACKGROUND_PREFIX + "?" + BELL;
export const DIM_TEXT = "\x1b[2m";
export const NORMAL_INTENSITY = "\x1b[22m";

export function textColor(channels: number[]) {
  return "\x1b[38;2;" + channels.join(";") + "m";
}

export function promptColors(
  channels: number[],
  outline: string,
  foreground: string,
  restore = foreground,
) {
  return {
    channels,
    outline,
    fill: "\x1b[48;2;" + channels.join(";") + "m" + foreground,
    reset: "\x1b[49m" + restore,
  };
}

export const WHITE_TEXT = "\x1b[38;2;255;255;255m";
export const BLACK_TEXT = "\x1b[38;2;0;0;0m";
export const RESET_CURSOR_COLOR = "\x1b]112" + BELL;

export function setCursorColor(color: string) {
  return "\x1b]12;" + color + BELL;
}

export const SAVE_TITLE = "\x1b[22;0t";
export const RESTORE_TITLE = "\x1b[23;0t";

export function setTitle(title: string) {
  return "\x1b]0;" + title + STRING_TERMINATOR;
}

export function reportActivity(activity: string, permission: string) {
  return "\x1b]7501;state=" + activity + ":app=kundi" + permission + STRING_TERMINATOR;
}

export const GRAPHICS_PREFIX = "\x1b_G";
export const GRAPHICS_QUERY_ID = 42;
export const QUERY_GRAPHICS =
  GRAPHICS_PREFIX + `a=q,i=${GRAPHICS_QUERY_ID},f=32,s=1,v=1;AAAAAA==` + STRING_TERMINATOR;
