import { createInterface } from "node:readline/promises";
import { Readable } from "node:stream";
import { json } from "node:stream/consumers";
import { z } from "zod";

const MAXIMUM_RESPONSE_BYTES = 1024 * 1024;
const REQUEST_ID = 1;

const progressNotification = z.object({
  method: z.literal("notifications/progress"),
  params: z.object({
    progressToken: z.string(),
    progress: z.number(),
    total: z.number().positive().optional(),
    message: z.string().optional(),
  }),
});

const toolResponse = z.object({
  id: z.literal(REQUEST_ID),
  result: z.object({
    isError: z.literal(false).optional(),
    content: z.array(z.object({ type: z.literal("text"), text: z.string() })),
    structuredContent: z.unknown().optional(),
  }),
});

async function* readEvents(input: Readable) {
  const lines = createInterface({ input, crlfDelay: Infinity });
  const data: string[] = [];

  for await (const line of lines) {
    if (line.startsWith("data:")) data.push(line.slice(5).trimStart());

    if (line !== "" || !data.length) continue;

    const message = data.join("\n");

    data.length = 0;

    if (message) yield message;
  }
}

const responseEnvelope = z.looseObject({ id: z.unknown().optional() });

async function readToolResponse(
  input: Readable,
  progressToken: string,
  onProgress?: (message: string) => void,
) {
  let previous: number | undefined;

  try {
    for await (const event of readEvents(input)) {
      const message = responseEnvelope.parse(JSON.parse(event));

      if (message.id === REQUEST_ID) return toolResponse.parse(message).result;

      const notification = progressNotification.safeParse(message);

      if (!notification.success) continue;

      const update = notification.data.params;

      if (update.progressToken !== progressToken) continue;

      if (previous !== undefined && update.progress <= previous) continue;

      previous = update.progress;
      const count = update.total ? `${update.progress}/${update.total}` : String(update.progress);

      onProgress?.(update.message?.trim() || count);
    }

    throw new Error("Missing MCP tool result.");
  } finally {
    if (previous !== undefined) onProgress?.("");
  }
}

function limitResponseSize() {
  let bytes = 0;

  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      bytes += chunk.byteLength;

      if (bytes > MAXIMUM_RESPONSE_BYTES) throw new Error("MCP response too large.");

      controller.enqueue(chunk);
    },
  });
}

type ToolRequest = {
  readonly endpoint: string;
  readonly apiKey: string | undefined;
  readonly name: string;
  readonly arguments: Record<string, string | number | string[]>;
  readonly signal: AbortSignal;
  readonly onProgress?: ((message: string) => void) | undefined;
};

export async function callMcpTool(request: ToolRequest) {
  const headers = new Headers({
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  });

  if (request.apiKey) headers.set("x-api-key", request.apiKey);

  const progressToken = crypto.randomUUID();
  const response = await fetch(request.endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: REQUEST_ID,
      method: "tools/call",
      params: { name: request.name, arguments: request.arguments, _meta: { progressToken } },
    }),
    signal: request.signal,
    redirect: "error",
  });

  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`MCP request failed (HTTP ${response.status}).`);
  }

  if (!response.body) throw new Error("Missing MCP response.");

  const input = Readable.fromWeb(response.body.pipeThrough(limitResponseSize()));

  try {
    if (response.headers.get("content-type")?.startsWith("text/event-stream"))
      return await readToolResponse(input, progressToken, request.onProgress);

    return toolResponse.parse(await json(input)).result;
  } finally {
    input.destroy();
  }
}
