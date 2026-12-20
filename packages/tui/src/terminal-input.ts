import { emitKeypressEvents, type Key } from "node:readline";
import { PassThrough } from "node:stream";
import {
  BACKGROUND_PREFIX,
  BELL,
  ESCAPE,
  GRAPHICS_PREFIX,
  GRAPHICS_QUERY_ID,
  KITTY_SHIFT_ENTER,
  PASTE_END,
  PASTE_START,
  STRING_TERMINATOR,
  XTERM_SHIFT_ENTER,
} from "./terminal-sequences.ts";
import type { BackgroundColor } from "./terminal.types.ts";

const BACKGROUND_COLOR = /^rgb:([\da-f]{1,4})\/([\da-f]{1,4})\/([\da-f]{1,4})$/i;
const INPUT_PREFIXES = [PASTE_START, BACKGROUND_PREFIX, GRAPHICS_PREFIX];
const MAXIMUM_RESPONSE_LENGTH = 64;
const RESPONSE_TIMEOUT = 250;
const ESCAPE_TIMEOUT = 30;

type InputHandlers = {
  onEscapeSequence: () => void;
  onKey: (character: string | undefined, key: Key) => void;
  onPaste: (text: string) => void;
  onGraphics: () => void;
  onBackground: (color: BackgroundColor) => void;
};

export function createTerminalInput(handlers: InputHandlers) {
  const keys = new PassThrough();

  emitKeypressEvents(keys);
  keys.on("keypress", handlers.onKey);

  const decoder = decodeTerminalInput((text) => keys.write(text), handlers);

  return {
    read(chunk: string) {
      if (chunk.includes(ESCAPE)) handlers.onEscapeSequence();

      decoder.read(chunk);
    },
    close() {
      decoder.close();
      keys.off("keypress", handlers.onKey);
      keys.destroy();
    },
  };
}

function decodeTerminalInput(write: (text: string) => void, handlers: InputHandlers) {
  let buffered = "";
  let paste: string | undefined;
  let timeout: NodeJS.Timeout | undefined;

  function flushKeys(length = buffered.length) {
    const text = buffered.slice(0, length);

    buffered = buffered.slice(length);

    if (text) write(text.replaceAll(KITTY_SHIFT_ENTER, "\n").replaceAll(XTERM_SHIFT_ENTER, "\n"));
  }

  function discardResponse() {
    buffered = "";
  }

  function readPaste() {
    const end = buffered.indexOf(PASTE_END);

    if (end < 0) {
      const split = Math.max(0, buffered.length - PASTE_END.length + 1);

      paste += buffered.slice(0, split);
      buffered = buffered.slice(split);

      return false;
    }

    const text = paste + buffered.slice(0, end);

    paste = undefined;
    buffered = buffered.slice(end + PASTE_END.length);
    handlers.onPaste(text.replaceAll(/\r\n?/g, "\n"));

    return true;
  }

  function read(chunk: string) {
    clearTimeout(timeout);
    buffered += chunk;

    while (true) {
      if (paste !== undefined && !readPaste()) return;

      const match = inputStart(buffered);

      if (!match) break;

      const { start, prefix } = match;

      flushKeys(start);

      if (prefix === PASTE_START) {
        buffered = buffered.slice(prefix.length);
        paste = "";

        continue;
      }

      const response = buffered.slice(prefix.length);
      const end = responseEnd(response);

      if (!end) {
        if (response.length >= MAXIMUM_RESPONSE_LENGTH) discardResponse();
        else timeout = setTimeout(discardResponse, RESPONSE_TIMEOUT);

        return;
      }

      const value = response.slice(0, end.index);

      if (prefix === GRAPHICS_PREFIX) {
        if (value === `i=${GRAPHICS_QUERY_ID};OK`) handlers.onGraphics();
      } else {
        const [, red, green, blue] = BACKGROUND_COLOR.exec(value) ?? [];

        if (red && green && blue) handlers.onBackground([red, green, blue]);
      }

      buffered = response.slice(end.index + end.length);
    }

    const escapeIndex = buffered.lastIndexOf(ESCAPE);

    if (
      escapeIndex >= 0 &&
      INPUT_PREFIXES.some((prefix) => prefix.startsWith(buffered.slice(escapeIndex)))
    ) {
      flushKeys(escapeIndex);
      timeout = setTimeout(flushKeys, ESCAPE_TIMEOUT);

      return;
    }

    flushKeys();
  }

  return { read, close: () => clearTimeout(timeout) };
}

function inputStart(text: string) {
  let first: { start: number; prefix: string } | undefined;

  for (const prefix of INPUT_PREFIXES) {
    const start = text.indexOf(prefix);

    if (start >= 0 && (!first || start < first.start)) first = { start, prefix };
  }

  return first;
}

function responseEnd(response: string) {
  const bell = response.indexOf(BELL);
  const terminator = response.indexOf(STRING_TERMINATOR);

  if (bell >= 0 && (terminator < 0 || bell < terminator))
    return { index: bell, length: BELL.length };

  if (terminator >= 0) return { index: terminator, length: STRING_TERMINATOR.length };

  return undefined;
}
