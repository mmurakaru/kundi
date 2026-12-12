import { mkdtempDisposable, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTracedAgentLoop } from "@kundi/agent/traced";
import type { TracedAgentLoopOptions } from "@kundi/agent/traced/types";
import { assert, describe, expect, it, onTestFinished, vi } from "vitest";
import { withLocalAgentSession } from "./local-agent-session.ts";

describe(withLocalAgentSession, () => {
  it("saves conversation messages and a versioned trace for a run", async () => {
    // Arrange
    await using stateDirectory = await mkdtempDisposable(join(tmpdir(), "kundi-session-"));

    vi.stubEnv("XDG_STATE_HOME", stateDirectory.path);
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });

    await withLocalAgentSession(
      { kind: "new", origin: { provider: "xai", model: "fixture-model" } },
      async (session) => {
        const streamResponse = vi
          .fn<TracedAgentLoopOptions["model"]["streamResponse"]>()
          .mockResolvedValueOnce({
            kind: "tool_calls",
            text: "",
            calls: [{ identifier: "call_1", name: "read", arguments: { path: "README.md" } }],
          })
          .mockResolvedValueOnce({ kind: "completed", text: "Hello!" });
        const publishTrace = vi.fn<TracedAgentLoopOptions["publishTrace"]>();

        // Act
        await runTracedAgentLoop({
          prompt: "Describe this project.",
          maximumModelCalls: 2,
          signal: new AbortController().signal,
          model: { streamResponse },
          tools: { run: async () => ({ content: "A local coding agent." }) },
          sessionLog: session.log,
          publishTrace,
          onText: vi.fn(),
        });

        const trace = publishTrace.mock.calls[0]?.[0];

        assert(trace);
        await session.writeTrace(trace);

        // Assert
        const sessionDirectory = join(
          stateDirectory.path,
          "kundi",
          "sessions",
          session.log.sessionIdentifier,
        );
        const messagesFile = join(sessionDirectory, "messages.jsonl");
        const entries = (await readFile(messagesFile, "utf8"))
          .trimEnd()
          .split("\n")
          .map((line) => JSON.parse(line));

        expect(entries).toMatchObject([
          {
            kind: "session",
            schemaVersion: 1,
            sessionIdentifier: session.log.sessionIdentifier,
            workingDirectory: process.cwd(),
            provider: "xai",
            model: "fixture-model",
            createdAt: expect.any(Number),
          },
          {
            traceIdentifier: trace.traceIdentifier,
            message: { role: "user", text: "Describe this project." },
          },
          { message: { role: "assistant", toolCalls: [{ identifier: "call_1" }] } },
          { message: { role: "tool", result: { output: { content: "A local coding agent." } } } },
          { message: { role: "assistant", text: "Hello!" } },
        ]);
        expect(trace.spans.map((span) => span.operation.kind)).toEqual(["model", "tool", "model"]);
        expect(
          JSON.parse(
            await readFile(
              join(sessionDirectory, "traces", `${trace.traceIdentifier}.json`),
              "utf8",
            ),
          ),
        ).toEqual({ ...trace, schemaVersion: 1 });
        expect((await stat(messagesFile)).mode & 0o777).toBe(0o600);
      },
    );
  });
});
