import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, vi } from "vitest";
import { writeLocalFile } from "../src/local-files.ts";

const testDirectories: string[] = [];

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await Promise.all(
    testDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

export function interceptRequests(response: (request: Request) => Response | Promise<Response>) {
  const requests: Request[] = [];

  const intercept: typeof fetch = async (target, options) => {
    const request = new Request(target, options);

    requests.push(request);

    return response(request);
  };

  vi.stubGlobal("fetch", intercept);

  return requests;
}

export function providerEventStream(events: readonly { readonly type: string }[]): Response {
  return new Response(
    events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""),
    { headers: { "Content-Type": "text/event-stream" } },
  );
}

type ResponseUsageFixture = {
  input_tokens: number;
  input_tokens_details?: { cached_tokens: number };
  output_tokens: number;
};

export function responsesStream(completed = true, usage?: ResponseUsageFixture): Response {
  const events = [
    { type: "response.output_text.delta", delta: "Hello" },
    { type: "response.output_text.delta", delta: "!" },
  ];
  const completion = { type: "response.completed", response: { output: [], usage } };

  return providerEventStream(completed ? [...events, completion] : events);
}

export async function createProviderTestDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "kundi-provider-"));

  testDirectories.push(directory);

  return directory;
}

export async function savedChatGPTAccount(expiresAt: number) {
  const directory = await createProviderTestDirectory();

  vi.stubEnv("XDG_STATE_HOME", directory);
  const authDirectory = join(directory, "kundi", "auth");
  const filename = join(authDirectory, "openai.json");
  const credentials = {
    access_token: "test-access",
    refresh_token: "test-refresh",
    id_token: "test-identity",
    token_type: "Bearer",
    expires_in: 3600,
    scope: "openid offline_access resource.invoke chatgpt.tokens.use.direct",
  };

  await writeLocalFile(
    filename,
    JSON.stringify({
      hostIdentifier: "urn:uuid:bbbaeeba-7900-4873-8256-b6ac022eca49",
      activeClient: "oaiapp_test",
      registrations: [
        { clientIdentifier: "oaiapp_test", subject: "test-user", expiresAt, credentials },
      ],
    }),
  );

  return { filename, credentials };
}
