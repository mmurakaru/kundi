import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { appendFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { AgentTraceRecord, TracedAgentLoopOptions } from "@kundi/agent/traced/types";
import {
  kundiDirectory,
  OWNER_ONLY_FILE_MODE,
  readLocalFile,
  withLocalLock,
  writeLocalFile,
} from "./local-files.ts";
import {
  createSessionHeader,
  parseSessionHistory,
  sessionIdentifierSchema,
  type SessionOrigin,
} from "./session-history.ts";

const TRACE_SCHEMA_VERSION = 1;

function lastSessionFile() {
  const workspace = createHash("sha256").update(process.cwd()).digest("hex");

  return join(kundiDirectory("state"), "last-session", workspace);
}

export type SessionSelection = { kind: "last" } | { kind: "resume"; identifier: string };

type SessionRequest = SessionSelection | { kind: "new"; origin: SessionOrigin };

async function resolveSessionIdentifier(request: SessionRequest) {
  if (request.kind === "new") return sessionIdentifierSchema.parse(randomUUID());

  const identifier =
    request.kind === "last" ? await readLocalFile(lastSessionFile()) : request.identifier;

  if (identifier === undefined) throw new Error("No saved session in this directory.");

  const parsed = sessionIdentifierSchema.safeParse(identifier);

  if (!parsed.success) throw new Error("Invalid session ID.");

  return parsed.data;
}

export type LocalAgentSession = ReturnType<typeof createLocalAgentSession>;

export async function withLocalAgentSession(
  request: SessionRequest,
  run: (session: LocalAgentSession) => Promise<void>,
) {
  const sessionIdentifier = await resolveSessionIdentifier(request);
  const directory = join(kundiDirectory("state"), "sessions", sessionIdentifier);
  const filename = join(directory, "messages.jsonl");

  if (request.kind !== "new" && !existsSync(filename)) throw new Error("Session not found.");

  await withLocalLock(directory, async () => {
    const history =
      request.kind === "new"
        ? { header: createSessionHeader(sessionIdentifier, request.origin), messages: [] }
        : parseSessionHistory((await readLocalFile(filename)) ?? "");

    if (history.header.sessionIdentifier !== sessionIdentifier)
      throw new Error("Session ID does not match the saved header.");

    if (history.header.workingDirectory !== process.cwd())
      throw new Error("Resume this session from its original working directory.");

    await run(createLocalAgentSession(filename, history));
  });
}

function createLocalAgentSession(
  filename: string,
  history: ReturnType<typeof parseSessionHistory>,
) {
  const { header } = history;
  const { sessionIdentifier } = header;
  const messages: Awaited<
    ReturnType<TracedAgentLoopOptions["sessionLog"]["readMessages"]>
  >[number][] = history.messages;

  const log: TracedAgentLoopOptions["sessionLog"] = {
    sessionIdentifier,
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
        join(dirname(filename), "traces", `${trace.traceIdentifier}.json`),
        JSON.stringify({ ...trace, schemaVersion: TRACE_SCHEMA_VERSION }),
      );
      await writeLocalFile(lastSessionFile(), sessionIdentifier);
    },
  };
}
