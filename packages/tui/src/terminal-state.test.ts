import { describe, expect, it } from "vitest";
import { emptyPrompt, insertText } from "./terminal-editor.ts";
import { createScreenState, createScreenWriter } from "./terminal-state.ts";
import { createRenderer } from "../presentation/terminal-screen.ts";

describe("terminal state", () => {
  it("grows upward without moving the footer or redrawing it on each key", () => {
    const screen = createScreenState({ path: "~/kundi", branch: "" }, "grok-4.7", "medium");
    const { writeFrame } = createScreenWriter(screen);
    const renderer = createRenderer();
    const initial = writeFrame(renderer, 42, 12);

    screen.prompt = insertText(emptyPrompt, "x".repeat(42));
    const next = writeFrame(renderer, 42, 12);

    expect(initial).toContain("\x1b[12;2H\x1b[2K~/kundi");
    expect(next).toContain("\x1b[9;2H\x1b[2K" + "x".repeat(40));
    expect(next).toContain("\x1b[10;2H\x1b[2Kxx");
    expect(next).toContain("\x1b[10;4H\x1b[?25h");
    expect(next).not.toContain("grok-4.7");
    screen.effort = "high";
    const update = writeFrame(renderer, 42, 12);

    expect(update).toContain("grok-4.7 / high");
    expect(update).not.toContain("xx");
  });

  it("keeps the transcript, stream and draft when the renderer changes", () => {
    const screen = createScreenState({ path: "~/kundi", branch: "" }, "model");
    const { writeFrame } = createScreenWriter(screen);

    screen.history.push("Question");
    screen.streaming = "Partial answer";
    screen.prompt = insertText(emptyPrompt, "Next question");
    writeFrame(createRenderer(), 60, 14);

    const replacement = createRenderer();
    const update = writeFrame(replacement, 60, 14);
    const resized = writeFrame(replacement, 48, 14);

    expect(update).not.toContain("\x1b[2K");
    expect(resized).toContain("Question");
    expect(resized).toContain("Partial answer");
    expect(resized).toContain("Next question");
  });

  it("displays terminal control sequences as text in every surface", () => {
    const control = "\x1b[2J";
    const screen = createScreenState({ path: control, branch: "" }, control);

    screen.history.push(control);
    const { writeFrame } = createScreenWriter(screen);

    screen.prompt = insertText(emptyPrompt, control);
    const output = writeFrame(createRenderer(), 60, 15);

    expect(output.split(control)).toHaveLength(2);
    expect(output.split("\\u001b[2J")).toHaveLength(5);
  });

  it("requires the whole command to fit before approval", () => {
    const screen = createScreenState({ path: "~/kundi", branch: "" }, "model");
    const { writeFrame } = createScreenWriter(screen);

    screen.approval = "Run shell command? " + "command ".repeat(20) + "[y/N]";
    expect(writeFrame(createRenderer(), 32, 8)).toContain("Resize to review");
    expect(screen.approvalVisible).toBe(false);
    expect(writeFrame(createRenderer(), 100, 24)).toContain("[y/N]");
    expect(screen.approvalVisible).toBe(true);
  });
});

it("reuses prompt images while scrolling and clears them when the viewport shrinks", () => {
  const screen = createScreenState({ path: "~/kundi", branch: "" }, "model");
  const { writeFrame } = createScreenWriter(screen);
  const render = createRenderer();

  screen.graphics = true;
  screen.history.push({ prompt: "hello" }, "one\ntwo\nthree\nfour\nfive");
  expect(writeFrame(render, 40, 8)).not.toContain("a=p");
  screen.scroll.position = 0;
  const first = writeFrame(render, 40, 8);

  expect(first).toContain("a=t");
  expect(first).toContain("a=p");
  expect(writeFrame(render, 40, 8)).not.toContain("\x1b_G");
  screen.scroll.position = 1;
  const moved = writeFrame(render, 40, 8);

  expect(moved).toContain("a=d,d=i");
  expect(moved).toContain("a=p");
  expect(moved).not.toContain("a=t");
  expect(writeFrame(render, 10, 5)).toContain("a=d,d=I");
  expect(writeFrame(render, 40, 8)).toContain("a=t");
});
