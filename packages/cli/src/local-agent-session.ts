import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { appendFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { AgentTraceRecord, TracedAgentLoopOptions } from "@kundi/agent/traced/types";
import {
  kundiDirectory,
  OWNER_ONLY_FILE_MODE,
  readLocalFile,
  writeLocalFile,
} from "./local-files.ts";
import { withLocalLock } from "./local-lock.ts";
import {
  createSessionHeader,
  parseSessionHistory,
  sessionIdSchema,
  type SessionOrigin,
} from "./session-history.ts";

const TRACE_SCHEMA_VERSION = 2;

function lastSessionFile() {
  const workspace = createHash("sha256").update(process.cwd()).digest("hex");

  return join(kundiDirectory("state"), "last-session", workspace);
}

export type SessionSelection = { kind: "last" } | { kind: "resume"; sessionId: string };

type SessionRequest = SessionSelection | { kind: "new"; origin: SessionOrigin };

async function resolveSessionId(request: SessionRequest) {
  if (request.kind === "new") return sessionIdSchema.parse(randomUUID());

  const sessionId =
    request.kind === "last" ? await readLocalFile(lastSessionFile()) : request.sessionId;

  if (sessionId === undefined) throw new Error("No saved session in this directory.");

  const parsed = sessionIdSchema.safeParse(sessionId);

  if (!parsed.success) throw new Error("Invalid session ID.");

  return parsed.data;
}

export type LocalAgentSession = ReturnType<typeof createLocalAgentSession>;

export async function withLocalAgentSession<Result>(
  request: SessionRequest,
  run: (session: LocalAgentSession) => Promise<Result>,
) {
  const sessionId = await resolveSessionId(request);
  const directory = join(kundiDirectory("state"), "sessions", sessionId);
  const filename = join(directory, "messages.jsonl");

  if (request.kind !== "new" && !existsSync(filename)) throw new Error("Session not found.");

  return withLocalLock(directory, async () => {
    const history =
      request.kind === "new"
        ? { header: createSessionHeader(sessionId, request.origin), messages: [] }
        : parseSessionHistory((await readLocalFile(filename)) ?? "");

    if (history.header.sessionId !== sessionId)
      throw new Error("Session ID does not match the saved header.");

    if (history.header.workingDirectory !== process.cwd())
      throw new Error("Resume this session from its original working directory.");

    return run(createLocalAgentSession(filename, history));
  });
}

function createLocalAgentSession(
  filename: string,
  history: ReturnType<typeof parseSessionHistory>,
) {
  const { header } = history;
  const { sessionId } = header;
  const messages: Awaited<
    ReturnType<TracedAgentLoopOptions["sessionLog"]["readMessages"]>
  >[number][] = history.messages;

  const log: TracedAgentLoopOptions["sessionLog"] = {
    sessionId,
    async readMessages() {
      return messages;
    },
    async append(event) {
      if (event.kind !== "message_added") return;

      const firstMessage = messages.length === 0;
      const prefix = firstMessage ? `${JSON.stringify(header)}\n` : "";

      await appendFile(filename, `${prefix}${JSON.stringify(event)}\n`, {
        flag: firstMessage ? "wx" : "a",
        mode: OWNER_ONLY_FILE_MODE,
      });
      messages.push(event.message);
    },
  };

  return {
    header,
    log,
    async writeTrace(trace: AgentTraceRecord): Promise<void> {
      await writeLocalFile(
        join(dirname(filename), "traces", `${trace.traceId}.json`),
        JSON.stringify({ ...trace, schemaVersion: TRACE_SCHEMA_VERSION }),
      );
      await writeLocalFile(lastSessionFile(), sessionId);
    },
  };
}
