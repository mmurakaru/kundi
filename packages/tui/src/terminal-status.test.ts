import { afterEach, describe, expect, it, vi } from "vitest";
import { createProgramStatus } from "./terminal-status.ts";

describe("terminal activity", () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  it("sets the pane title, reports permission requests and removes the permission when work resumes", () => {
    const status = createProgramStatus();
    const start = status.start();

    const working = status.report("working");
    const blocked = status.report("blocked");
    const resumed = status.report("working");

    expect(start).toContain("\x1b]0;kundi\x1b\\");
    expect(start).toContain("\x1b]7501;state=idle:app=kundi\x1b\\");
    expect(working).toContain("\x1b]0;working\x1b\\");
    expect(blocked).toContain("\x1b]0;kundi\x1b\\");
    expect(blocked).toContain("state=blocked:app=kundi:kind=permission:msg=");
    const message = blocked.split("msg=")[1]?.slice(0, -2) ?? "";

    expect(Buffer.from(message, "base64").toString()).toBe("Approve a shell command");
    expect(working).toContain("state=working:app=kundi");
    expect(resumed).toBe(working);
  });

  it.each(["done", "error"] as const)("keeps %s until the next interaction", (state) => {
    const status = createProgramStatus();

    status.start();
    status.report("working");
    expect(status.acknowledge()).toBe("");
    expect(status.report(state)).toContain("\x1b]0;kundi\x1b\\\x1b]7501;state=" + state);
    expect(status.acknowledge()).toContain("state=idle:app=kundi");
    expect(status.acknowledge()).toBe("");
  });

  it("shows stopped for one second while reporting idle activity", () => {
    vi.useFakeTimers();
    const status = createProgramStatus();
    const output: string[] = [];

    status.report("working");
    status.interrupted((text) => output.push(text));
    vi.advanceTimersByTime(999);
    expect(output).toEqual(["\x1b]0;stopped\x1b\\\x1b]7501;state=idle:app=kundi\x1b\\"]);
    vi.advanceTimersByTime(1);
    expect(output[1]).toContain("\x1b]0;kundi\x1b\\");
  });

  it("cancels the title reset on a new turn or exit", () => {
    vi.useFakeTimers();
    const status = createProgramStatus();
    const output: string[] = [];

    status.interrupted((text) => output.push(text));
    status.report("working");
    vi.advanceTimersByTime(1000);
    expect(output).toHaveLength(1);
    status.interrupted((text) => output.push(text));
    status.stop();
    vi.advanceTimersByTime(1000);
    expect(output).toHaveLength(2);
  });

  it("returns to idle and restores the title on interruption without clearing other records", () => {
    const status = createProgramStatus();

    status.start();
    status.report("working");
    expect(status.stop()).toBe(
      "\x1b]0;kundi\x1b\\\x1b]7501;state=idle:app=kundi\x1b\\\x1b]0;\x1b\\\x1b[23;0t",
    );
  });
});
