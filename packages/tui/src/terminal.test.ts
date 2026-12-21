import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { expect, it, vi } from "vitest";
import * as presentation from "../presentation/terminal-screen.ts";
import { startTerminal } from "./terminal.ts";
import type { TerminalTurn, UpdatePresentation } from "./terminal.types.ts";

function createTerminal() {
  const stdin = Object.assign(new PassThrough(), {
    isRaw: false,
    setRawMode(enabled: boolean) {
      this.isRaw = enabled;
    },
  });
  const stdout = Object.assign(new EventEmitter(), {
    columns: 80,
    rows: 24,
    write: vi.fn(),
  });
  const options = {
    directoryLabel: async () => ({ path: "~/project", branch: "" }),
    model: "model",
    effort: undefined,
    signal: new AbortController().signal,
    submit: async () => {},
  };

  return { stdin, stdout, options };
}

it("restores the terminal if a redraw fails after startup", async () => {
  const terminal = createTerminal();
  const render = vi.fn(presentation.createRenderer());
  const running = startTerminal(
    terminal.options,
    { ...presentation, createRenderer: () => render },
    undefined,
    terminal,
  );

  await vi.waitFor(() => expect(terminal.stdin.isRaw).toBe(true));
  render.mockImplementationOnce(() => {
    throw new Error("Redraw failed");
  });

  terminal.stdout.emit("resize");
  await expect(running).rejects.toThrow("Redraw failed");
  expect(terminal.stdin.isRaw).toBe(false);
  expect(terminal.stdout.write).toHaveBeenLastCalledWith(expect.stringContaining("\x1b[?1049l"));
});

it("accepts the next prompt while the previous branch lookup is pending", async () => {
  const terminal = createTerminal();
  const controller = new AbortController();
  const lookup = Promise.withResolvers<{ path: string; branch: string }>();
  const directoryLabel = vi
    .fn()
    .mockResolvedValueOnce({ path: "~/project", branch: "main" })
    .mockReturnValueOnce(lookup.promise)
    .mockResolvedValue({ path: "~/project", branch: "next" });
  const prompts: string[] = [];
  const options = {
    ...terminal.options,
    signal: controller.signal,
    directoryLabel,
    async submit(prompt: string) {
      prompts.push(prompt);
    },
  };
  const running = startTerminal(options, presentation, undefined, terminal);

  try {
    await vi.waitFor(() => expect(terminal.stdin.isRaw).toBe(true));
    terminal.stdin.write("first\r");
    await vi.waitFor(() =>
      expect(terminal.stdout.write).toHaveBeenCalledWith(expect.stringContaining("state=done")),
    );
    terminal.stdin.write("second\r");
    expect(prompts).toEqual(["first", "second"]);
    await vi.waitFor(() =>
      expect(terminal.stdout.write).toHaveBeenCalledWith(expect.stringContaining("next")),
    );
    lookup.resolve({ path: "~/project", branch: "old" });
    terminal.stdout.columns = 90;
    await new Promise((resolve) => setImmediate(resolve));
    terminal.stdout.emit("resize");
    expect(terminal.stdout.write).not.toHaveBeenCalledWith(expect.stringContaining("old"));
  } finally {
    lookup.resolve({ path: "~/project", branch: "old" });
    controller.abort();
    await running;
  }
});

it("restores the terminal if applying a background response fails", async () => {
  const terminal = createTerminal();
  const running = startTerminal(
    terminal.options,
    {
      ...presentation,
      terminalColors() {
        throw new Error("Color update failed");
      },
    },
    undefined,
    terminal,
  );

  await vi.waitFor(() => expect(terminal.stdin.isRaw).toBe(true));
  terminal.stdin.write("\x1b]11;rgb:ffff/ffff/ffff\x07");
  await expect(running).rejects.toThrow("Color update failed");
  expect(terminal.stdin.isRaw).toBe(false);
  expect(terminal.stdout.write).toHaveBeenLastCalledWith(expect.stringContaining("\x1b[?1049l"));
});

it("keeps the draft and working renderer if a hot update fails", async () => {
  const terminal = createTerminal();
  const subscription = Promise.withResolvers<UpdatePresentation>();
  const running = startTerminal(
    terminal.options,
    presentation,
    async (update) => subscription.resolve(update),
    terminal,
  );
  const update = await subscription.promise;

  try {
    terminal.stdin.write("draft");
    update({
      ...presentation,
      createRenderer: () => () => {
        throw new Error("Broken renderer");
      },
    });
    terminal.stdin.write(" text");
    await vi.waitFor(() =>
      expect(terminal.stdout.write).toHaveBeenCalledWith(expect.stringContaining("draft text")),
    );
  } finally {
    terminal.stdin.write("\x03");
    await running;
  }
});

it.each([
  ["y", true],
  ["y\r", true],
  ["\r", false],
] as const)("requires a fresh approval after display for %j", async (keys, approved) => {
  const terminal = createTerminal();
  const controller = new AbortController();
  const answers: boolean[] = [];
  const flushed = Promise.withResolvers<() => void>();

  terminal.stdout.write.mockImplementation((_text: string, done?: () => void) => {
    if (done) flushed.resolve(done);
  });

  async function submit(_prompt: string, turn: TerminalTurn) {
    answers.push(await turn.confirm("Run command?", turn.signal));
  }

  const running = startTerminal(
    { ...terminal.options, signal: controller.signal, submit },
    presentation,
    undefined,
    terminal,
  );

  try {
    await vi.waitFor(() => expect(terminal.stdin.isRaw).toBe(true));
    vi.useFakeTimers();
    terminal.stdin.write("run\r");
    const finishWrite = await flushed.promise;

    terminal.stdin.write("y");
    finishWrite();
    terminal.stdin.write("y");
    await vi.advanceTimersByTimeAsync(250);
    expect(answers).toEqual([]);

    terminal.stdin.write("yes");
    await vi.advanceTimersByTimeAsync(250);
    terminal.stdin.write("\x1b[200~y\x1b[201~");
    await vi.advanceTimersByTimeAsync(250);
    expect(answers).toEqual([]);

    terminal.stdout.rows = 2;
    terminal.stdout.emit("resize");
    terminal.stdout.rows = 24;
    terminal.stdout.emit("resize");
    terminal.stdin.write("y");
    await vi.advanceTimersByTimeAsync(250);
    expect(answers).toEqual([]);

    terminal.stdin.write(keys);
    await vi.advanceTimersByTimeAsync(250);
    expect(answers).toEqual([approved]);
  } finally {
    controller.abort();
    await running;
    vi.useRealTimers();
  }
});

it("cancels a pending approval before readline finishes decoding Escape", async () => {
  const terminal = createTerminal();
  const controller = new AbortController();
  const answer = Promise.withResolvers<boolean>();

  terminal.stdout.write.mockImplementation((_text: string, done?: () => void) => done?.());

  async function submit(_prompt: string, turn: TerminalTurn) {
    answer.resolve(await turn.confirm("Run command?", turn.signal));
  }

  const running = startTerminal(
    { ...terminal.options, signal: controller.signal, submit },
    presentation,
    undefined,
    terminal,
  );

  try {
    await vi.waitFor(() => expect(terminal.stdin.isRaw).toBe(true));
    terminal.stdin.write("run\r");
    await new Promise((resolve) => setTimeout(resolve, 150));
    terminal.stdin.write("y");
    terminal.stdin.write("\x1b");
    await expect(answer.promise).resolves.toBe(false);
  } finally {
    controller.abort();
    await running;
  }
});

it("scrolls by line and page without editing the draft", async () => {
  const terminal = createTerminal();
  const controller = new AbortController();
  const submit = vi.fn(async () => {});
  const options = {
    ...terminal.options,
    signal: controller.signal,
    history: ["one\ntwo\nthree\nfour\nfive\nsix"],
    submit,
  };

  terminal.stdout.rows = 6;
  const running = startTerminal(options, presentation, undefined, terminal);

  async function scroll(keys: string, firstLine: string) {
    terminal.stdout.write.mockClear();
    terminal.stdin.write(keys);
    await new Promise((resolve) => setImmediate(resolve));
    expect(terminal.stdout.write).toHaveBeenCalledWith(
      expect.stringContaining("\x1b[1;3H\x1b[2K" + firstLine),
    );
  }

  try {
    await vi.waitFor(() => expect(terminal.stdin.isRaw).toBe(true));
    terminal.stdin.write("draft");
    await scroll("\x1b[A\x1b[A", "three");
    await scroll("\x1b[5~", "one");
    await scroll("\x1bOB", "two");
    await scroll("\x1b[6~", "four");
    await scroll("\x1b[B", "five");
    terminal.stdin.write("\r");
    expect(submit).toHaveBeenCalledWith("draft", expect.anything());
  } finally {
    controller.abort();
    await running;
  }
});

it("switches from outlines only on a successful graphics reply without editing the draft", async () => {
  const terminal = createTerminal();
  const submit = vi.fn(async () => {});
  const options = { ...terminal.options, history: [{ prompt: "hello" }], submit };
  const running = startTerminal(options, presentation, undefined, terminal);

  const output = () => terminal.stdout.write.mock.calls.map(([text]) => text).join("");

  try {
    await vi.waitFor(() => expect(output()).toContain("╭"));
    terminal.stdin.write("bef\x1b_Gi=42;EINVAL\x1b\\");
    expect(output()).not.toContain("\x1b_Ga=t");
    terminal.stdin.write("\x1b_");
    terminal.stdin.write("Gi=42;O");
    terminal.stdin.write("K\x1b");
    terminal.stdin.write("\\ore\x1b]11;rgb:00/00/00\x07");
    expect(output()).toContain("\x1b_Ga=p");
    expect(output()).toContain("z=-1");
    expect(output()).not.toContain("\x1b[48;2;");
    terminal.stdout.write.mockClear();
    terminal.stdout.columns = 72;
    terminal.stdout.emit("resize");
    expect(output()).toContain("a=p");
    terminal.stdout.write.mockClear();
    terminal.stdin.write("\x1b]11;rgb:00/00/00\x07");
    expect(output()).not.toContain("a=t");
    terminal.stdin.write("\r");
    expect(submit).toHaveBeenCalledWith("before", expect.anything());
  } finally {
    terminal.stdin.write("\x04");
    terminal.stdin.end();
    await running;
  }
  expect(terminal.stdout.write).toHaveBeenLastCalledWith(expect.stringContaining("a=d,d=I"));
});

it("keeps complete and unfinished graphics replies in a paste and accepts subsequent keys", async () => {
  const terminal = createTerminal();
  const submit = vi.fn(async () => {});
  const running = startTerminal({ ...terminal.options, submit }, presentation, undefined, terminal);
  const captured = "before\x1b_Gi=42;OK\x1b\\after\x1b_Gunfinished";

  try {
    await vi.waitFor(() => expect(terminal.stdin.isRaw).toBe(true));
    terminal.stdin.write("start\x1b[20");
    terminal.stdin.write("0~" + captured + "\x1b[2");
    terminal.stdin.write("01~end\r");
    expect(submit).toHaveBeenCalledWith("start" + captured + "end", expect.anything());
  } finally {
    terminal.stdin.end();
    await running;
  }
});
