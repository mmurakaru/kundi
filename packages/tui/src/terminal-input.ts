import { emitKeypressEvents, type Key } from "node:readline";
import { PassThrough } from "node:stream";
import {
  BACKGROUND_PREFIX,
  BELL,
  ESCAPE,
  KITTY_SHIFT_ENTER,
  STRING_TERMINATOR,
  XTERM_SHIFT_ENTER,
} from "./terminal-sequences.ts";
import type { BackgroundColor } from "./terminal.types.ts";

const BACKGROUND_COLOR = /^rgb:([\da-f]{1,4})\/([\da-f]{1,4})\/([\da-f]{1,4})$/i;
const MAXIMUM_RESPONSE_LENGTH = 64;
const RESPONSE_TIMEOUT = 250;
const ESCAPE_TIMEOUT = 30;

type InputHandlers = {
  onEscapeSequence: () => void;
  onKey: (character: string | undefined, key: Key) => void;
  onPaste: (text: string) => void;
  onBackground: (color: BackgroundColor) => void;
};

export function createTerminalInput(handlers: InputHandlers) {
  const keys = new PassThrough();
  let paste: string | undefined;

  function handleKey(character: string | undefined, key: Key) {
    if (key.name === "paste-start") {
      paste = "";

      return;
    }

    if (key.name === "paste-end") {
      if (paste !== undefined) handlers.onPaste(paste.replaceAll(/\r\n?/g, "\n"));

      paste = undefined;

      return;
    }

    if (paste !== undefined) {
      paste += key.sequence ?? "";

      return;
    }

    handlers.onKey(character, key);
  }

  emitKeypressEvents(keys);
  keys.on("keypress", handleKey);

  const decoder = decodeTerminalInput((text) => keys.write(text), handlers.onBackground);

  return {
    read(chunk: string) {
      if (chunk.includes(ESCAPE)) handlers.onEscapeSequence();

      decoder.read(chunk);
    },
    close() {
      decoder.close();
      keys.off("keypress", handleKey);
      keys.destroy();
    },
  };
}

function decodeTerminalInput(
  write: (text: string) => void,
  onBackground: InputHandlers["onBackground"],
) {
  let buffered = "";
  let timeout: NodeJS.Timeout | undefined;

  function flushKeys() {
    const text = buffered;

    buffered = "";
    write(text.replaceAll(KITTY_SHIFT_ENTER, "\n").replaceAll(XTERM_SHIFT_ENTER, "\n"));
  }

  function discardResponse() {
    buffered = "";
  }

  function read(chunk: string) {
    clearTimeout(timeout);
    buffered += chunk;

    while (true) {
      const start = buffered.indexOf(BACKGROUND_PREFIX);

      if (start < 0) break;

      const response = buffered.slice(start + BACKGROUND_PREFIX.length);
      const end = responseEnd(response);

      if (!end) {
        write(buffered.slice(0, start));
        buffered = buffered.slice(start);

        if (response.length >= MAXIMUM_RESPONSE_LENGTH) discardResponse();
        else timeout = setTimeout(discardResponse, RESPONSE_TIMEOUT);

        return;
      }

      const [, red, green, blue] = BACKGROUND_COLOR.exec(response.slice(0, end.index)) ?? [];

      if (red && green && blue) onBackground([red, green, blue]);

      buffered = buffered.slice(0, start) + response.slice(end.index + end.length);
    }

    const escapeIndex = buffered.lastIndexOf(ESCAPE);

    if (escapeIndex >= 0 && BACKGROUND_PREFIX.startsWith(buffered.slice(escapeIndex))) {
      write(buffered.slice(0, escapeIndex));
      buffered = buffered.slice(escapeIndex);
      timeout = setTimeout(flushKeys, ESCAPE_TIMEOUT);

      return;
    }

    flushKeys();
  }

  return { read, close: () => clearTimeout(timeout) };
}

function responseEnd(response: string) {
  const bell = response.indexOf(BELL);
  const terminator = response.indexOf(STRING_TERMINATOR);

  if (bell >= 0 && (terminator < 0 || bell < terminator))
    return { index: bell, length: BELL.length };

  if (terminator >= 0) return { index: terminator, length: STRING_TERMINATOR.length };

  return undefined;
}
