import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { assert, describe, expect, it, vi } from "vitest";
import { createProviderTestDirectory } from "../test/provider-test-fixtures.ts";
import { parseSessionHistory } from "./session-history.ts";

const executeFile = promisify(execFile);
const CLI_ENTRY = fileURLToPath(new URL("./cli.ts", import.meta.url));
const CLI_TRANSPORT = fileURLToPath(new URL("../test/cli-provider-transport.ts", import.meta.url));

async function setupSession() {
  const state = await createProviderTestDirectory();
  const directory = await createProviderTestDirectory();
  const sessions = join(state, "kundi", "sessions");

  await mkdir(join(state, "kundi"));
  await writeFile(join(state, "kundi", "config.json"), JSON.stringify({ provider: "xai" }));

  const env = {
    ...process.env,
    XDG_CONFIG_HOME: state,
    XDG_STATE_HOME: state,
    XAI_API_KEY: "test-grok",
    KUNDI_TEST_TRANSPORT_MODE: "resume",
  };

  const invoke = (cwd: string, ...commandArguments: string[]) =>
    executeFile(process.execPath, ["--import", CLI_TRANSPORT, CLI_ENTRY, ...commandArguments], {
      cwd,
      env,
    });

  return { directory, sessions, invoke, env };
}

describe("CLI resume", () => {
  it.each([
    { firstPrompt: "Correct the draft", onLaunch: true },
    { firstPrompt: "Correct the draft", onLaunch: false },
    { firstPrompt: "Wait for cancellation", onLaunch: false },
  ])(
    "keeps the same conversation and provider after $firstPrompt (on launch: $onLaunch)",
    async ({ firstPrompt, onLaunch }) => {
      const { directory, sessions, env } = await setupSession();
      const cancelled = firstPrompt === "Wait for cancellation";
      const initialArguments = onLaunch ? [firstPrompt] : [];
      const terminal = spawn(
        process.execPath,
        ["--import", CLI_TRANSPORT, CLI_ENTRY, ...initialArguments],
        {
          cwd: directory,
          env: { ...env, KUNDI_TEST_TERMINAL: "1", KUNDI_SOUND: "0", TERM: "xterm-256color" },
        },
      );
      const closed = once(terminal, "close");
      let screen = "";

      terminal.stdout.setEncoding("utf8").on("data", (chunk: string) => {
        screen += chunk;
      });
      const waitForScreen = (text: string) =>
        vi.waitFor(() => expect(screen).toContain(text), { timeout: 3000 });

      try {
        await waitForScreen("grok-4.7 / high");

        if (!onLaunch) terminal.stdin.write(firstPrompt + "\r");

        if (cancelled) {
          const [notice] = await once(terminal.stderr, "data");

          expect(notice.toString()).toContain("Waiting for cancellation");
          screen = "";
          terminal.stdin.write("\x03");
          await waitForScreen("0;stopped");
          await waitForScreen("0;kundi");
        } else {
          await waitForScreen("state=done");
          await waitForScreen("Reading the file");
          expect(screen).toContain(firstPrompt);
        }

        screen = "";
        terminal.stdin.write("Which model?\r");
        await waitForScreen("state=done");
        terminal.stdin.write("\x03");
        expect((await closed)[0]).toBe(0);
      } finally {
        if (terminal.exitCode === null) terminal.kill();
      }

      const saved = await readdir(sessions);
      const [sessionId] = saved;

      expect(saved).toHaveLength(1);
      assert(sessionId);
      expect(screen).toContain("kundi resume " + sessionId);
      const log = await readFile(join(sessions, sessionId, "messages.jsonl"), "utf8");
      const { header, messages } = parseSessionHistory(log);

      expect(header.provider).toBe("xai");
      expect(messages).toMatchObject([
        { role: "user", text: firstPrompt },
        ...(cancelled ? [] : [{ role: "assistant", text: "Reading the file" }]),
        { role: "user", text: "Which model?" },
        { role: "assistant", text: "xai grok-4.7" },
      ]);
    },
  );

  it.each([
    ["End early", 1],
    ["Interrupt the stream", 130],
  ] as const)("prints the partial answer once when the stream stops (%s)", async (prompt, code) => {
    const { directory, invoke } = await setupSession();

    await expect(invoke(directory, prompt)).rejects.toMatchObject({
      code,
      stdout: "Partial answer\n",
    });

    const next = await invoke(directory, "resume", "--last", "Continue");

    expect(JSON.parse(next.stdout)).toMatchObject([
      { role: "user", content: prompt },
      { role: "user", content: "Continue" },
    ]);
  });

  it("prints one answer and exits even when prompt runs in a terminal", async () => {
    const { directory, env } = await setupSession();
    const result = await executeFile(
      process.execPath,
      ["--import", CLI_TRANSPORT, CLI_ENTRY, "prompt", "--provider", "xai", "Correct the draft"],
      {
        cwd: directory,
        env: { ...env, KUNDI_TEST_TERMINAL: "1", TERM: "xterm-256color" },
        timeout: 3000,
      },
    );

    expect(result.stdout).toBe("Reading the file\n");
    expect(result.stderr).toBe("");
  });

  it("requires a single nonempty argument for prompt", async () => {
    const { directory, invoke } = await setupSession();

    await Promise.all(
      [[], ["  "], ["two", "arguments"]].map((args) =>
        expect(invoke(directory, "prompt", ...args)).rejects.toMatchObject({
          stderr: expect.stringContaining("Usage: kundi prompt"),
        }),
      ),
    );
  });

  it("prints only the corrected answer and replays it on resume", async () => {
    const { directory, invoke } = await setupSession();
    const answer = await invoke(directory, "Correct the draft");

    expect(answer.stdout).toBe("Reading the file\n");
    const next = await invoke(directory, "resume", "--last", "Continue");

    expect(JSON.parse(next.stdout)).toMatchObject([
      { role: "user", content: "Correct the draft" },
      { role: "assistant", content: "Reading the file" },
      { role: "user", content: "Continue" },
    ]);
  });

  it("replays saved tool results and writes a new trace in the same session", async () => {
    const { directory, sessions, invoke } = await setupSession();

    await writeFile(join(directory, "example.txt"), "original");
    await invoke(directory, "Read the file");
    const [sessionId] = await readdir(sessions);

    assert(sessionId);
    await writeFile(join(directory, "example.txt"), "changed");
    const answer = await invoke(directory, "resume", sessionId, "What did you read?");

    expect(JSON.parse(answer.stdout)).toMatchObject([
      { role: "user", content: "Read the file" },
      {
        type: "function_call",
        call_id: "call_1",
        name: "read",
        arguments: '{"path":"example.txt"}',
      },
      {
        type: "function_call_output",
        call_id: "call_1",
        output: expect.stringContaining("original"),
      },
      { role: "assistant", content: "File read" },
      { role: "user", content: "What did you read?" },
    ]);
    expect(await readdir(sessions)).toEqual([sessionId]);
    const session = join(sessions, sessionId);
    const traces = await readdir(join(session, "traces"));
    const messages = (await readFile(join(session, "messages.jsonl"), "utf8")).trim().split("\n");

    expect(traces).toHaveLength(2);
    expect(messages).toHaveLength(7);
    for (const trace of traces) {
      expect(messages.join("\n")).toContain(basename(trace, ".json"));
    }
  });

  it("resumes the most recent session in the current directory only", async () => {
    const { directory, invoke } = await setupSession();
    const other = await createProviderTestDirectory();

    await invoke(directory, "First");
    await invoke(directory, "Second");
    await expect(invoke(other, "resume", "--last", "Next")).rejects.toMatchObject({
      stderr: "kundi: No saved session in this directory.\n",
    });
    await invoke(other, "Unrelated");
    const result = await invoke(directory, "resume", "--last", "Next");

    expect(JSON.parse(result.stdout)).toMatchObject([
      { role: "user", content: "Second" },
      { role: "assistant" },
      { role: "user", content: "Next" },
    ]);
  });

  it("keeps the original provider and model after the default provider changes", async () => {
    const { directory, invoke } = await setupSession();

    await invoke(directory, "--model", "original-model", "Start");
    await invoke(directory, "config", "set", "provider", "openai");
    const resumed = await invoke(directory, "resume", "--last", "Which model?");
    const override = await invoke(
      directory,
      "resume",
      "--last",
      "--model",
      "other-model",
      "Which model?",
    );

    const next = await invoke(directory, "resume", "--last", "Which model?");

    expect(next.stdout).toBe("xai original-model\n");
    expect(resumed.stdout).toBe("xai original-model\n");
    expect(override.stdout).toBe("xai other-model\n");
  });

  it("rejects a provider or directory switch without changing history", async () => {
    const { directory, sessions, invoke } = await setupSession();
    const other = await createProviderTestDirectory();

    await invoke(directory, "Start");
    const [sessionId] = await readdir(sessions);

    assert(sessionId);
    const filename = join(sessions, sessionId, "messages.jsonl");
    const original = await readFile(filename, "utf8");

    await expect(
      invoke(directory, "resume", "--last", "--provider", "openai", "Next"),
    ).rejects.toMatchObject({
      stderr: "kundi: This session uses xai. Cannot resume with openai.\n",
    });
    await expect(invoke(other, "resume", sessionId, "Next")).rejects.toMatchObject({
      stderr: "kundi: Resume this session from its original working directory.\n",
    });
    expect(await readFile(filename, "utf8")).toBe(original);
  });

  it("refuses to guess the provider of an older session without a header", async () => {
    const { directory, sessions, invoke } = await setupSession();
    const sessionId = crypto.randomUUID();
    const session = join(sessions, sessionId);

    await mkdir(session, { recursive: true });
    await writeFile(
      join(session, "messages.jsonl"),
      '{"kind":"message_added","message":{"role":"user","text":"old"}}\n',
    );
    await expect(invoke(directory, "resume", sessionId, "Next")).rejects.toMatchObject({
      stderr: "kundi: Missing or invalid session header. Start a new session.\n",
    });
  });

  it("serializes simultaneous follow-ups to the same conversation", async () => {
    const { directory, invoke } = await setupSession();

    await invoke(directory, "Start");
    const answers = await Promise.all([
      invoke(directory, "resume", "--last", "One"),
      invoke(directory, "resume", "--last", "Two"),
    ]);

    expect(answers.map((answer) => JSON.parse(answer.stdout).length).toSorted()).toEqual([3, 5]);
  });

  it("requires exactly one selector and a follow-up prompt outside a terminal", async () => {
    const { directory, invoke } = await setupSession();
    const usage = 'kundi resume (--last | <session-id>) "prompt"';

    expect((await invoke(directory, "resume", "--help")).stdout).toContain(usage);

    const invalidCommands = [
      ["resume", "--last"],
      ["resume", "--last", crypto.randomUUID(), "Next"],
      ["resume", "Next"],
      ["--last", "Next"],
    ];

    await Promise.all(
      invalidCommands.map((command) =>
        expect(invoke(directory, ...command)).rejects.toMatchObject({
          stderr: `kundi: Usage: ${usage}\n`,
        }),
      ),
    );
  });

  it.each([
    ['{"kind":', "Incomplete session log."],
    ["private message text\n", "Invalid session message at line 4."],
  ])(
    "rejects a damaged log without printing its contents or appending a prompt (%#)",
    async (suffix, error) => {
      const { directory, sessions, invoke } = await setupSession();

      await invoke(directory, "Start");
      const [sessionId] = await readdir(sessions);

      assert(sessionId);
      const filename = join(sessions, sessionId, "messages.jsonl");
      const partial = (await readFile(filename, "utf8")) + suffix;

      await writeFile(filename, partial);
      await expect(invoke(directory, "resume", "--last", "Next")).rejects.toMatchObject({
        stderr: `kundi: ${error}\n`,
      });
      expect(await readFile(filename, "utf8")).toBe(partial);
    },
  );

  it("rejects a tool call interrupted before its result was saved", async () => {
    const { directory, sessions, invoke } = await setupSession();

    await writeFile(join(directory, "example.txt"), "original");
    await invoke(directory, "Read the file");
    const [sessionId] = await readdir(sessions);

    assert(sessionId);
    const filename = join(sessions, sessionId, "messages.jsonl");
    const lines = (await readFile(filename, "utf8")).split("\n");
    const interrupted = lines.slice(0, 3).join("\n") + "\n";

    await writeFile(filename, interrupted);
    await expect(invoke(directory, "resume", "--last", "Next")).rejects.toMatchObject({
      stderr: "kundi: Missing tool result in session log.\n",
    });
    expect(await readFile(filename, "utf8")).toBe(interrupted);
  });

  it("rejects missing and malformed session IDs without creating a conversation", async () => {
    const { directory, sessions, invoke } = await setupSession();

    await invoke(directory, "Start");
    const before = await readdir(sessions);

    await expect(invoke(directory, "resume", "../other", "Next")).rejects.toMatchObject({
      stderr: "kundi: Invalid session ID.\n",
    });
    await expect(invoke(directory, "resume", crypto.randomUUID(), "Next")).rejects.toMatchObject({
      stderr: "kundi: Session not found.\n",
    });
    expect(await readdir(sessions)).toEqual(before);
  });
});
