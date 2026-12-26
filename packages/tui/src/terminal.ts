import type { Key } from "node:readline";
import { editPrompt, emptyPrompt, insertText } from "./terminal-editor.ts";
import { createTerminalInput } from "./terminal-input.ts";
import {
  ENTER_SCREEN,
  LEAVE_SCREEN,
  QUERY_BACKGROUND,
  QUERY_GRAPHICS,
  RESET_CURSOR_COLOR,
} from "./terminal-sequences.ts";
import { createScreenState, createScreenWriter, type ScreenState } from "./terminal-state.ts";
import { createProgramStatus } from "./terminal-status.ts";
import type {
  BackgroundColor,
  Presentation,
  TerminalOptions,
  TerminalStreams,
  TranscriptEntry,
  UpdatePresentation,
} from "./terminal.types.ts";

const STREAM_FRAME_INTERVAL = 16;
const READY_DELAY = 2;
const APPROVAL_QUIET_TIME = 100;

export async function startTerminal(
  options: TerminalOptions,
  presentation: Presentation,
  subscribe?: (update: UpdatePresentation) => Promise<void>,
  { stdin, stdout }: TerminalStreams = process,
): Promise<void> {
  const { signal, model, effort, history } = options;
  const directory = await options.directoryLabel();

  signal.throwIfAborted();
  const screen = createScreenState(directory, model, effort, history, options.promptAlignment);
  const status = createProgramStatus();
  let renderError: Error | undefined;
  const display = createDisplay(screen, presentation, stdout, (error) => {
    renderError = error;
    session.close();
  });
  const session = createSession(options, screen, display, status, stdout);
  const input = createTerminalInput(session);
  const wasRaw = stdin.isRaw;
  let readyTimer: NodeJS.Timeout | undefined;

  try {
    stdin.setRawMode(true);
    stdin.setEncoding("utf8");
    stdin.on("data", input.read);
    stdin.once("end", session.close);
    stdout.on("resize", session.resize);
    process.on("SIGTERM", session.close);
    process.on("SIGHUP", session.close);
    signal.addEventListener("abort", session.close, { once: true });

    stdout.write(status.start() + ENTER_SCREEN);
    display.resize();
    stdout.write(QUERY_GRAPHICS);

    if (options.initialPrompt) session.submit(options.initialPrompt);

    if (options.onReady) readyTimer = setTimeout(options.onReady, READY_DELAY);

    await subscribe?.(display.updatePresentation);
    await session.closed;

    if (renderError) throw renderError;
  } finally {
    clearTimeout(readyTimer);
    session.close();
    stdin.off("data", input.read);
    stdin.off("end", session.close);
    stdout.off("resize", session.resize);
    process.off("SIGTERM", session.close);
    process.off("SIGHUP", session.close);
    signal.removeEventListener("abort", session.close);
    input.close();
    stdin.pause();
    stdin.setRawMode(wasRaw);
    stdout.write(display.reset() + LEAVE_SCREEN + status.stop());

    if (session.requestedExit()) options.onExit?.();
  }
}

function createDisplay(
  screen: ScreenState,
  presentation: Presentation,
  stdout: TerminalStreams["stdout"],
  onFailure: (error: Error) => void,
) {
  const { writeFrame, clear } = createScreenWriter(screen);
  let render = presentation.createRenderer();
  let background: BackgroundColor | undefined;
  let frame: NodeJS.Timeout | undefined;
  let inputPending = false;
  let closed = false;

  function applyColors(source: Presentation) {
    if (!background) return "";

    const colors = source.terminalColors(...background);

    screen.promptStyle = colors.prompt;
    screen.dimStyle = colors.dim;

    return colors.terminal;
  }

  function draw(repaint = false) {
    if (closed) return;

    try {
      if (repaint && background) stdout.write(applyColors(presentation));

      stdout.write(writeFrame(render, stdout.columns, stdout.rows, repaint));
    } catch (error) {
      onFailure(
        error instanceof Error ? error : new Error("Terminal redraw failed", { cause: error }),
      );
    }
  }

  function drawInput() {
    if (inputPending) return;

    inputPending = true;
    queueMicrotask(() => {
      inputPending = false;
      draw();
    });
  }

  function drawStream() {
    if (closed || frame) return;

    frame = setTimeout(() => {
      frame = undefined;
      draw();
    }, STREAM_FRAME_INTERVAL);
  }

  function updatePresentation(next: Presentation) {
    if (closed) return;

    try {
      const replacement = next.createRenderer();
      const colors = applyColors(next);
      const output = writeFrame(replacement, stdout.columns, stdout.rows);

      stdout.write(colors + output);
      presentation = next;
      render = replacement;
    } catch {
      draw(true);
    }
  }

  return {
    draw,
    drawInput,
    drawStream,
    updatePresentation,
    resize() {
      draw();
      stdout.write(QUERY_BACKGROUND);
    },
    onBackground(color: BackgroundColor) {
      if (background?.every((channel, index) => channel === color[index])) return;

      background = color;
      draw(true);
    },
    onGraphics() {
      if (screen.graphics) return;

      screen.graphics = true;
      draw();
    },
    reset: () => clear() + (background ? RESET_CURSOR_COLOR : ""),
    close() {
      closed = true;
      clearTimeout(frame);
    },
  };
}

function createSession(
  options: TerminalOptions,
  screen: ScreenState,
  display: ReturnType<typeof createDisplay>,
  status: ReturnType<typeof createProgramStatus>,
  stdout: TerminalStreams["stdout"],
) {
  const closed = Promise.withResolvers<void>();
  let closing = false;
  let requestedExit = false;
  let active: AbortController | undefined;
  let pending: Promise<void> | undefined;
  let latestLookup: ReturnType<TerminalOptions["directoryLabel"]> | undefined;
  let approval: ReturnType<typeof createApproval> | undefined;

  function close() {
    if (closing) return;

    closing = true;
    display.close();
    active?.abort();
    closed.resolve(pending);
  }

  function interrupt() {
    if (!active || active.signal.aborted) return;

    active.abort();
    status.interrupted((output) => stdout.write(output));
  }

  async function confirm(request: string, signal: AbortSignal) {
    signal.throwIfAborted();
    const pendingApproval = createApproval(screen);

    approval = pendingApproval;
    screen.approval = request + " [y/N]";
    signal.addEventListener("abort", pendingApproval.deny, { once: true });

    try {
      display.draw();
      stdout.write(status.report("blocked"), pendingApproval.shown);

      return await pendingApproval.answer;
    } finally {
      pendingApproval.reset();
      approval = undefined;
      screen.approval = "";
      signal.removeEventListener("abort", pendingApproval.deny);

      if (!signal.aborted) stdout.write(status.report("working"));

      display.drawStream();
    }
  }

  function onMessage(entry: TranscriptEntry) {
    screen.streaming = "";

    if (entry) screen.history.push(entry);

    display.drawStream();
  }

  async function refreshDirectory() {
    const lookup = options.directoryLabel();

    latestLookup = lookup;
    const directory = await lookup;

    if (closing || latestLookup !== lookup) return;

    screen.directory = directory;
    display.drawStream();
  }

  function submit(prompt: string) {
    pending = runTurn(prompt);
  }

  async function runTurn(prompt: string) {
    active = new AbortController();
    const { signal } = active;

    screen.history.push({ prompt });
    screen.scroll.position = screen.scroll.maximum;
    screen.prompt = emptyPrompt;
    stdout.write(status.report("working"));
    display.drawInput();

    try {
      await options.submit(prompt, {
        signal,
        confirm,
        onMessage,
        onProgress(message, callId) {
          screen.progress = { callId, message: message.slice(0, 256).replaceAll(/[\r\n\t]/g, " ") };
          display.drawStream();
        },
        onEffort(effort) {
          screen.effort = effort;
          display.drawStream();
        },
        onText(text) {
          screen.streaming += text;
          display.drawStream();
        },
      });

      if (!signal.aborted) stdout.write(status.report("done"));
    } catch (error) {
      if (screen.streaming) onMessage(screen.streaming);

      if (signal.aborted) return;

      stdout.write(status.report("error"));
      onMessage(error instanceof Error ? error.message : "Run failed.");
    } finally {
      screen.progress = { callId: "", message: "" };
      active = undefined;
      display.drawStream();

      if (!closing) void refreshDirectory().catch(() => undefined);
    }
  }

  function acknowledge() {
    const output = status.acknowledge();

    if (output) stdout.write(output);
  }

  function onKey(character: string | undefined, key: Key) {
    if (closing) return;

    acknowledge();

    const cancel = key.ctrl && key.name === "c";
    const endOfInput =
      key.ctrl && key.name === "d" && !active && !screen.prompt.text && !screen.approval;

    if (cancel && active) return interrupt();

    if (cancel || endOfInput) {
      requestedExit = true;

      return close();
    }

    if (approval) return approval.onKey(character, key);

    if (key.name === "escape") return interrupt();

    handlePrompt(character, key);
  }

  function handlePrompt(character: string | undefined, key: Key) {
    if (key.name === "return" && !key.meta && !key.shift) {
      if (!active && screen.prompt.text.trim()) submit(screen.prompt.text);

      return;
    }

    const { scroll } = screen;

    switch (key.name) {
      case "up":
        scroll.position = Math.max(0, scroll.position - 1);
        break;
      case "down":
        scroll.position = Math.min(scroll.maximum, scroll.position + 1);
        break;
      case "pageup":
        scroll.position = Math.max(0, scroll.position - scroll.page);
        break;
      case "pagedown":
        scroll.position = Math.min(scroll.maximum, scroll.position + scroll.page);
        break;
      default:
        scroll.position = scroll.maximum;
        screen.prompt = editPrompt(screen.prompt, character, key);
    }

    display.drawInput();
  }

  return {
    closed: closed.promise,
    submit,
    close,
    requestedExit: () => requestedExit,
    onKey,
    onBackground: display.onBackground,
    onGraphics: display.onGraphics,
    onEscapeSequence: () => approval?.reset(),
    resize() {
      approval?.reset();
      display.resize();
    },
    onPaste(text: string) {
      if (closing) return;

      if (approval) return approval.reset();

      acknowledge();
      screen.prompt = insertText(screen.prompt, text);
      display.drawInput();
    },
  };
}

function createApproval(screen: ScreenState) {
  const response = Promise.withResolvers<boolean>();
  let readyAt = Infinity;
  let timer: NodeJS.Timeout | undefined;

  function reset() {
    clearTimeout(timer);
    timer = undefined;
    readyAt = Math.max(readyAt, performance.now() + APPROVAL_QUIET_TIME);
  }

  function deny() {
    response.resolve(false);
  }

  return {
    answer: response.promise,
    deny,
    reset,
    shown() {
      readyAt = performance.now() + APPROVAL_QUIET_TIME;
    },
    onKey(character: string | undefined, key: Key) {
      if (key.name === "return" && timer) {
        timer.refresh();

        return;
      }

      if (key.name === "escape" || key.name === "n" || key.name === "return") return deny();

      const ready = screen.approvalVisible && performance.now() >= readyAt;

      reset();

      if (ready && character === "y") {
        timer = setTimeout(() => {
          if (screen.approvalVisible) response.resolve(true);
        }, APPROVAL_QUIET_TIME);
      }
    },
  };
}
