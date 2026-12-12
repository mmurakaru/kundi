import { OPENAI_RESOURCE } from "../src/providers/openai-oauth.ts";
import { XAI_RESOURCE } from "../src/providers/providers.ts";
import {
  GROK_DEVICE_AUTHORIZATION_ENDPOINT,
  GROK_TOKEN_ENDPOINT,
} from "../src/providers/xai-sign-in.ts";

function providerResponseStream(provider: "openai" | "xai"): Response {
  const events = [
    { type: "response.output_text.delta", delta: provider },
    { type: "response.completed", response: { output: [] } },
  ];

  return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""), {
    headers: { "content-type": "text/event-stream" },
  });
}

globalThis.fetch = async (target, options) => {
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
          { slug: "gpt-6.2-sol", visibility: "list" },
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
