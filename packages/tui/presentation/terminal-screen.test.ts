import { stripVTControlCharacters } from "node:util";
import { describe, expect, it } from "vitest";
import { emptyPrompt, insertText } from "../src/terminal-editor.ts";
import { createScreenState } from "../src/terminal-state.ts";
import { createRenderer } from "./terminal-screen.ts";

describe("terminal screen", () => {
  it("shows the last lines of a large submitted paste", () => {
    const state = createScreenState({ path: "~/project", branch: "" }, "model");
    const render = createRenderer();

    state.history.push("line\n".repeat(140_000) + "end");

    expect(render(state, 80, 6).frame.slice(0, 3)).toEqual(["line", "end", ""]);
  });

  it("rewraps saved messages after a resize and appends each new message once", () => {
    const state = createScreenState({ path: "~/project", branch: "" }, "model");
    const render = createRenderer();

    state.history.push("abcdefghijkl");
    expect(render(state, 12, 10).frame.slice(0, 2)).toEqual(["abcdefghij", "kl"]);
    state.history.push("next");
    expect(render(state, 40, 10).frame.slice(0, 3)).toEqual(["abcdefghijkl", "", "next"]);
    state.history.push("last");
    expect(render(state, 40, 10).frame[4]).toBe("last");
  });

  it("scrolls across the boundary between saved and streaming lines", () => {
    const state = createScreenState({ path: "~/project", branch: "" }, "model");
    const render = createRenderer();

    state.history.push("first", "second");
    state.streaming = "a\nb\nc\nd";

    const visible = () => {
      const { frame, scroll } = render(state, 40, 6);

      state.scroll = scroll;

      return frame.slice(0, 3);
    };

    expect(visible()).toEqual(["b", "c", "d"]);
    state.scroll.position = 2;
    expect(visible()).toEqual(["second", "", "a"]);
    state.streaming += "\ne\nf";
    expect(visible()).toEqual(["second", "", "a"]);
    state.scroll.position = 0;
    expect(visible()).toEqual(["first", "", "second"]);
  });

  it("keeps the cursor in view when the draft fills the transcript area", () => {
    const state = createScreenState({ path: "~/project", branch: "" }, "model");
    const render = createRenderer();

    state.prompt = insertText(emptyPrompt, "a\nb\nc\nd\ne");
    const bottom = render(state, 40, 6);

    expect(bottom.frame.slice(0, 4)).toEqual(["b", "c", "d", "e"]);
    expect(bottom.cursorRow).toBe(3);
    state.prompt = { ...state.prompt, cursor: 2 };
    const top = render(state, 40, 6);

    expect(top.frame.slice(0, 4)).toEqual(["a", "b", "c", "d"]);
    expect(top.cursorRow).toBe(1);
  });
});

it("dims each wrapped read path without styling adjacent messages", () => {
  const state = createScreenState({ path: "~/project", branch: "" }, "model");
  const render = createRenderer();

  state.history.push({ readPath: "my notes.md" }, "read plain text");
  const initial = render(state, 12, 12);

  expect(initial.frame.slice(0, 4)).toEqual([
    "read \x1b[2mmy no\x1b[22m",
    "\x1b[2mtes.md\x1b[22m",
    "",
    "read plain",
  ]);
  state.dimStyle = { start: "\x1b[38;2;77;77;77m", end: "\x1b[38;2;0;0;0m" };
  expect(render(state, 12, 12).frame[0]).toBe("read \x1b[38;2;77;77;77mmy no\x1b[38;2;0;0;0m");
});

it("right-aligns a prompt as one block and keeps replies and drafts on the left", () => {
  const state = createScreenState({ path: "~/project", branch: "" }, "model");
  const render = createRenderer();

  state.history.push({ prompt: "12345678界\n\nnext" }, "next");
  state.prompt = insertText(emptyPrompt, "draft");

  const { frame } = render(state, 22, 14);
  const narrow = frame.map(stripVTControlCharacters);

  expect(frame.join("")).not.toContain("\x1b[48;");
  expect(narrow.slice(0, 7)).toEqual([
    "      ╭────────────╮",
    "      │ 12345678界 │",
    "      │            │",
    "      │ next       │",
    "      ╰────────────╯",
    "",
    "next",
  ]);
  expect(narrow[11]).toBe("draft");

  state.graphics = true;
  const resized = render(state, 20, 14).frame.map(stripVTControlCharacters);

  expect(resized.slice(1, 5)).toEqual([
    "        12345678  ",
    "        界        ",
    "                  ",
    "        next      ",
  ]);
});

it("keeps words together when wrapping a submitted prompt", () => {
  const state = createScreenState({ path: "~/project", branch: "" }, "model");

  state.graphics = true;
  state.history.push({ prompt: "what has changed?" });
  const { frame } = createRenderer()(state, 22, 12);

  expect(frame.slice(1, 3).map(stripVTControlCharacters)).toEqual([
    "          what has  ",
    "          changed?  ",
  ]);
});

it("aligns both edges with the left margin for multiline prompts", () => {
  const state = createScreenState(
    { path: "~/project", branch: "" },
    "model",
    undefined,
    [{ prompt: "hello\nworld" }],
    "left",
  );
  const render = createRenderer();
  const outline = render(state, 80, 14).frame.map(stripVTControlCharacters);

  expect(outline.slice(0, 4)).toEqual(["╭───────╮", "│ hello │", "│ world │", "╰───────╯"]);
  state.graphics = true;
  const { frame, placements } = render(state, 80, 14);

  expect(frame.slice(1, 3).map(stripVTControlCharacters)).toEqual(["  hello  ", "  world  "]);
  expect(placements).toContain("\x1b[1;3H");
  expect(placements).toContain("\x1b[4;10H");
});

it("keeps the query in place as search progress and the answer arrive", () => {
  const state = createScreenState({ path: "~/project", branch: "" }, "model");
  const render = createRenderer();

  const lines = () => render(state, 80, 12).frame.slice(0, 5).map(stripVTControlCharacters);

  state.history.push(
    { searchQuery: "Node.js streams", callId: "first" },
    { searchQuery: "TypeScript", callId: "second" },
  );
  const initial = ["web_search Node.js streams", "", "web_search TypeScript", "", ""];

  expect(lines()).toEqual(initial);
  state.progress = { callId: "first", message: "Searching the web for Node.js streams" };
  expect(lines()).toEqual(initial);
  state.progress = { callId: "first", message: "2/5" };
  expect(lines()[0]).toBe("web_search Node.js streams · 2/5");
  state.progress = { callId: "first", message: "Long update ".repeat(10) };
  expect(lines()).toEqual(initial);
  state.progress = { callId: "first", message: "" };
  state.streaming = "Answer";
  expect(lines()).toEqual([...initial.slice(0, 4), "Answer"]);
});
