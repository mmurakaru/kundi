import { describe, expect, it } from "vitest";
import { editPrompt, emptyPrompt, insertText } from "./terminal-editor.ts";

describe("terminal editor", () => {
  it("removes a whole grapheme before the cursor and keeps the suffix", () => {
    let prompt = insertText(emptyPrompt, "one\ne\u0301🛖");

    prompt = editPrompt(prompt, undefined, { name: "left" });
    prompt = editPrompt(prompt, undefined, { name: "backspace" });
    prompt = insertText(prompt, "two");
    expect(prompt.text).toBe("one\ntwo🛖");
  });
});
