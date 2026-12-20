import { z } from "zod";
import { OPENAI_RESOURCE } from "../src/providers/openai-oauth.ts";
import { XAI_RESOURCE } from "../src/providers/providers.ts";
import {
  GROK_DEVICE_AUTHORIZATION_ENDPOINT,
  GROK_TOKEN_ENDPOINT,
} from "../src/providers/xai-sign-in.ts";

const replayRequest = z.object({
  model: z.string(),
  input: z.array(z.looseObject({ content: z.string().optional(), type: z.string().optional() })),
});

function providerResponseStream(text: string, output: readonly object[] = []): Response {
  const events = [
    { type: "response.output_text.delta", delta: text },
    { type: "response.completed", response: { output } },
  ];

  return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""), {
    headers: { "content-type": "text/event-stream" },
  });
}

function partialResponse(prompt: string | undefined) {
  if (prompt !== "End early" && prompt !== "Interrupt the stream") return undefined;

  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const delta of ["Partial ", "answer"]) {
        const event = { type: "response.output_text.delta", delta };

        controller.enqueue(new TextEncoder().encode("data: " + JSON.stringify(event) + "\n\n"));
      }

      if (prompt === "End early") controller.close();
      else
        setImmediate(() => {
          process.emit("SIGINT", "SIGINT");
          controller.close();
        });
    },
  });

  return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

if (process.env["KUNDI_TEST_TERMINAL"] === "1") {
  Object.assign(process.stdin, { isTTY: true, setRawMode() {} });
  Object.assign(process.stdout, { isTTY: true, columns: 100, rows: 24 });
}

globalThis.fetch = async (target, options) => {
  if (process.env["KUNDI_TEST_TRANSPORT_MODE"] === "resume") {
    const request = new Request(target, options);
    const { input, model } = replayRequest.parse(await request.json());
    const prompt = input.at(-1)?.content;

    const partial = partialResponse(prompt);

    if (partial) return partial;

    if (prompt === "Wait for cancellation") {
      return new Promise<Response>((_resolve, reject) => {
        request.signal.addEventListener("abort", () => reject(request.signal.reason), {
          once: true,
        });
        process.stderr.write("Waiting for cancellation");
      });
    }

    if (prompt === "Correct the draft") {
      return providerResponseStream("Checking", [
        { type: "message", content: [{ type: "output_text", text: "Reading the file" }] },
      ]);
    }

    if (prompt === "Which model?" && request.url === `${XAI_RESOURCE}/responses`)
      return providerResponseStream(`xai ${model}`);

    if (input.length === 1 && prompt === "Read the file") {
      return providerResponseStream("", [
        {
          type: "function_call",
          call_id: "call_1",
          name: "read",
          arguments: '{"path":"example.txt"}',
        },
      ]);
    }

    return providerResponseStream(
      input.at(-1)?.type === "function_call_output" ? "File read" : JSON.stringify(input),
    );
  }

  if (process.env["KUNDI_TEST_TRANSPORT_MODE"] !== "providers") {
    throw new Error("Unexpected network request");
  }

  const request = new Request(target, options);

  switch (request.url) {
    case GROK_DEVICE_AUTHORIZATION_ENDPOINT:
      return Response.json({
        device_code: "fixture-device",
        user_code: "FIXTURE-CODE",
        verification_uri: new URL("/activate", GROK_DEVICE_AUTHORIZATION_ENDPOINT).href,
        expires_in: 30,
        interval: 0.001,
      });
    case GROK_TOKEN_ENDPOINT:
      return Response.json({
        access_token: "fixture-grok",
        refresh_token: "fixture-refresh",
        expires_in: 3600,
      });
    case `${OPENAI_RESOURCE}/models`:
      return Response.json({
        models: [
          { slug: "fixture-model", visibility: "list" },
          { slug: "hidden-model", visibility: "hidden" },
          { slug: "gpt-6.3-astra", visibility: "list" },
        ],
      });
    case `${OPENAI_RESOURCE}/responses`:
      return providerResponseStream("openai");
    case `${XAI_RESOURCE}/language-models`:
      if (request.headers.get("authorization") !== "Bearer test-grok")
        return new Response(null, { status: 401 });

      return Response.json({ models: [{ id: "grok-4.7" }, { id: "fixture-grok" }] });
    case `${XAI_RESOURCE}/responses`:
      return providerResponseStream("xai");
    default:
      throw new Error(`Unexpected provider request: ${request.method} ${request.url}`);
  }
};
