import { describe, expect, it } from "vitest";
import { footer, terminalColors, wrapPromptLines, wrapText } from "./terminal-layout.ts";

describe("terminal layout", () => {
  it("keeps wide characters intact at a wrap and places the caret after a full row", () => {
    expect(wrapText("abc界🛖", 4, 6)).toEqual({
      lines: ["abc", "界🛖", ""],
      cursorRow: 2,
      cursorColumn: 0,
    });
  });

  it("chooses a contrasting cursor for both common terminal response precisions", () => {
    expect(terminalColors("ffff", "ffff", "ffff").terminal).toContain("#0f4c81");
    expect(terminalColors("10", "16", "1b").terminal).toContain("#f0eee9");
  });
});

it("blends only the branch into the background and preserves footer alignment", () => {
  const directory = { path: "~/my repo", branch: "main" };
  const dark = terminalColors("00", "00", "00");
  const light = terminalColors("ffff", "ffff", "ffff");

  expect(footer(directory, "model", 21, dark.dim)).toBe(
    "~/my repo \x1b[38;2;179;179;179mmain\x1b[38;2;255;255;255m  model",
  );
  expect(footer(directory, "model", 12, light.dim)).toBe(
    "… \x1b[38;2;77;77;77mmain\x1b[38;2;0;0;0m model",
  );
});

it("wraps escaped controls and respects explicit breaks at the prompt width", () => {
  expect(wrapPromptLines("hello \nnext", 5)).toEqual(["hello", "next"]);
  expect(wrapPromptLines("\x1b", 3)).toEqual(["\\u0", "01b"]);
});
