import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import {
  createProviderTestDirectory,
  savedChatGPTAccount,
} from "../test/provider-test-fixtures.ts";

const executeFile = promisify(execFile);
const CLI_ENTRY = fileURLToPath(new URL("./cli.ts", import.meta.url));
const PROMPT = "List all available agent tools";

const PROVIDER_FIXTURE = `
globalThis.fetch = async (target, options) => {
  const request = new Request(target, options);
  switch (request.url) {
    case "https://auth.x.ai/oauth2/device/code":
      return Response.json({
        device_code: "fixture-device",
        user_code: "FIXTURE-CODE",
        verification_uri: "https://auth.x.ai/activate",
        expires_in: 30,
        interval: 0.001,
      });
    case "https://auth.x.ai/oauth2/token":
      return Response.json({
        access_token: "fixture-grok",
        refresh_token: "fixture-refresh",
        expires_in: 3600,
      });
    case "https://api.openai.com/v1/models":
      return Response.json({ models: [{ slug: "fixture-model", visibility: "list" }] });
    case "https://api.openai.com/v1/responses":
      return responseStream("openai");
    case "https://api.x.ai/v1/responses":
      return responseStream("xai");
    default:
      throw new Error("Unexpected request URL");
  }
};

function responseStream(provider) {
  const events = [
    { type: "response.output_text.delta", delta: provider },
    { type: "response.completed", response: { output: [] } },
  ];

  return new Response(events.map((event) => "data: " + JSON.stringify(event) + "\\n\\n").join(""), {
    headers: { "content-type": "text/event-stream" },
  });
}
`;

describe("CLI provider selection", () => {
  it("uses the last successful login for bare prompts and keeps overrides local to one run", async () => {
    // Arrange
    await savedChatGPTAccount(Date.now() + 3_600_000);
    const directory = await createProviderTestDirectory();
    const configDirectory = join(directory, "config", "kundi");
    const transport = join(directory, "transport.mjs");

    await mkdir(configDirectory, { recursive: true });
    await writeFile(join(configDirectory, "config.json"), JSON.stringify({ provider: "openai" }));
    await writeFile(transport, PROVIDER_FIXTURE);

    const invoke = (arguments_: readonly string[]) =>
      executeFile(process.execPath, ["--import", transport, CLI_ENTRY, ...arguments_], {
        cwd: directory,
        env: { ...process.env, XDG_CONFIG_HOME: join(directory, "config"), XAI_API_KEY: "" },
      });

    // Act
    const beforeLogin = await invoke([PROMPT]);

    await invoke(["login", "xai"]);
    const afterLogin = await invoke([PROMPT]);
    const override = await invoke(["--provider", "openai", PROMPT]);
    const nextPrompt = await invoke([PROMPT]);

    // Assert
    expect(beforeLogin.stdout.trim()).toBe("openai");
    expect(afterLogin.stdout.trim()).toBe("xai");
    expect(override.stdout.trim()).toBe("openai");
    expect(nextPrompt.stdout.trim()).toBe("xai");
  });
});

describe("CLI configuration", () => {
  it("documents and sets the default provider without contacting a provider", async () => {
    // Arrange
    const directory = await createProviderTestDirectory();
    const configHome = join(directory, "config");
    const configDirectory = join(configHome, "kundi");
    const configFile = join(configDirectory, "config.json");
    const transport = join(directory, "transport.mjs");

    await mkdir(configDirectory, { recursive: true });
    await writeFile(
      configFile,
      JSON.stringify({ provider: "openai", models: { openai: "fixture-model" } }),
    );
    await writeFile(
      transport,
      'globalThis.fetch = async () => { throw new Error("Unexpected network request"); };',
    );

    const invoke = (arguments_: readonly string[]) =>
      executeFile(process.execPath, ["--import", transport, CLI_ENTRY, ...arguments_], {
        cwd: directory,
        env: {
          ...process.env,
          XDG_CONFIG_HOME: configHome,
          XDG_STATE_HOME: join(directory, "state"),
        },
      });

    // Act
    const help = await invoke(["--help"]);
    const selected = await invoke(["config", "set", "provider", "xai"]);

    // Assert
    expect(help.stdout).toContain("kundi config set provider <openai|xai>");
    expect(help.stdout).toContain("--provider");
    expect(help.stderr).toBe("");
    expect(selected.stdout).toBe("xai\n");
    expect(JSON.parse(await readFile(configFile, "utf8"))).toEqual({
      provider: "xai",
      models: { openai: "fixture-model" },
    });
    await expect(invoke(["config", "set", "provider", "invalid"])).rejects.toMatchObject({
      code: 1,
    });
    expect(JSON.parse(await readFile(configFile, "utf8"))).toMatchObject({ provider: "xai" });
  });
});
