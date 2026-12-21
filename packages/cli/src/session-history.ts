import { z } from "zod";
import { providerName } from "./providers/providers.ts";

const SESSION_SCHEMA_VERSION = 2;

export const sessionIdSchema = z.uuid().brand<"SessionId">();

const sessionHeader = z.object({
  kind: z.literal("session"),
  schemaVersion: z.literal(SESSION_SCHEMA_VERSION),
  sessionId: sessionIdSchema,
  workingDirectory: z.string().min(1),
  provider: providerName,
  model: z.string().min(1),
  createdAt: z.int().nonnegative(),
});

export type SessionOrigin = Pick<z.infer<typeof sessionHeader>, "provider" | "model">;

export function checkProvider(provider: string, requested: string | undefined) {
  if (requested && requested !== provider)
    throw new Error(`This session uses ${provider}. Cannot resume with ${requested}.`);
}

export function createSessionHeader(
  sessionId: z.infer<typeof sessionIdSchema>,
  origin: SessionOrigin,
  workingDirectory: string,
) {
  return sessionHeader.parse({
    kind: "session",
    schemaVersion: SESSION_SCHEMA_VERSION,
    sessionId,
    workingDirectory,
    ...origin,
    createdAt: Date.now(),
  });
}

function parseSessionHeader(line: string) {
  try {
    return sessionHeader.parse(JSON.parse(line));
  } catch {
    throw new Error("Missing or invalid session header. Start a new session.");
  }
}

const storedMessage = z.object({
  kind: z.literal("message_added"),
  message: z.discriminatedUnion("role", [
    z.object({ role: z.literal("user"), text: z.string() }),
    z.object({
      role: z.literal("assistant"),
      text: z.string(),
      toolCalls: z.array(z.object({ id: z.string(), name: z.string(), arguments: z.json() })),
    }),
    z.object({
      role: z.literal("tool"),
      callId: z.string(),
      result: z.union([
        z.object({ kind: z.literal("success"), output: z.json() }),
        z.object({ kind: z.enum(["error", "skipped"]), message: z.string() }),
      ]),
    }),
  ]),
});

function parseSessionMessage(line: string, lineNumber: number) {
  try {
    return storedMessage.parse(JSON.parse(line)).message;
  } catch {
    throw new Error(`Invalid session message at line ${lineNumber}.`);
  }
}

export function parseSessionHistory(content: string) {
  if (!content.endsWith("\n")) throw new Error("Incomplete session log.");

  const [firstLine, ...lines] = content.slice(0, -1).split("\n");
  const header = parseSessionHeader(firstLine ?? "");

  const messages = lines.map((line, index) => parseSessionMessage(line, index + 2));
  const pendingCalls = new Set<string>();

  for (const [index, message] of messages.entries()) {
    if (message.role === "tool") {
      if (!pendingCalls.delete(message.callId))
        throw new Error(`Unexpected tool result at line ${index + 2}.`);

      continue;
    }

    if (pendingCalls.size) throw new Error("Missing tool result in session log.");

    if (message.role === "assistant") {
      for (const call of message.toolCalls) pendingCalls.add(call.id);
    }
  }

  if (pendingCalls.size) throw new Error("Missing tool result in session log.");

  return { header, messages };
}
