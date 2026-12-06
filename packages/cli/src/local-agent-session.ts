import { randomUUID } from "node:crypto";
import { appendFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { AgentTraceRecord, TracedAgentLoopOptions } from "@kundi/agent/traced/types";
import { kundiDirectory, writeLocalFile } from "./local-files.ts";

export async function createLocalAgentSession() {
  const sessionIdentifier = randomUUID();
  const sessionsDirectory = join(kundiDirectory("state"), "sessions");
  const directory = join(sessionsDirectory, sessionIdentifier);
  const filename = join(directory, "messages.jsonl");
  const messages: Awaited<
    ReturnType<TracedAgentLoopOptions["sessionLog"]["readMessages"]>
  >[number][] = [];

  await mkdir(sessionsDirectory, { recursive: true, mode: 0o700 });
  await mkdir(directory, { mode: 0o700 });

  const log: TracedAgentLoopOptions["sessionLog"] = {
    sessionIdentifier,
    async readMessages() {
      return messages;
    },
    async append(event) {
      if (event.kind !== "message_added") return;

      await appendFile(filename, `${JSON.stringify(event)}\n`, { mode: 0o600 });
      messages.push(event.message);
    },
  };

  return {
    log,
    writeTrace(trace: AgentTraceRecord): Promise<void> {
      return writeLocalFile(
        join(directory, "traces", `${trace.traceIdentifier}.json`),
        JSON.stringify(trace),
      );
    },
  };
}
