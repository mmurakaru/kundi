import type { Key } from "node:readline";
import { graphemes } from "./terminal-text.ts";

type Prompt = Readonly<{ text: string; cursor: number }>;

export const emptyPrompt: Prompt = { text: "", cursor: 0 };

export function insertText({ text, cursor }: Prompt, value: string): Prompt {
  return {
    text: text.slice(0, cursor) + value + text.slice(cursor),
    cursor: cursor + value.length,
  };
}

export function editPrompt(prompt: Prompt, character: string | undefined, key: Key): Prompt {
  const { text, cursor } = prompt;

  if (key.ctrl) {
    if (key.name === "a") return { text, cursor: 0 };

    if (key.name === "e") return { text, cursor: text.length };

    if (key.name === "u") return { text: text.slice(cursor), cursor: 0 };

    return prompt;
  }

  if (key.name === "return" || key.name === "enter") return insertText(prompt, "\n");

  if (key.meta) return prompt;

  if (character && !/\p{Cc}/u.test(character)) return insertText(prompt, character);

  const segments = graphemes(text);
  const previous = segments.containing(cursor - 1)?.index ?? 0;
  const next = cursor + (segments.containing(cursor)?.segment.length ?? 0);

  switch (key.name) {
    case "left":
      return { text, cursor: previous };
    case "right":
      return { text, cursor: next };
    case "home":
      return { text, cursor: 0 };
    case "end":
      return { text, cursor: text.length };
    case "backspace":
      return { text: text.slice(0, previous) + text.slice(cursor), cursor: previous };
    case "delete":
      return { text: text.slice(0, cursor) + text.slice(next), cursor };
    default:
      return prompt;
  }
}
