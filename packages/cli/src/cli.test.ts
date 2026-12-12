import { execFile } from "node:child_process";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import cliManifest from "../package.json" with { type: "json" };
import {
  createProviderTestDirectory,
  savedChatGPTAccount,
} from "../test/provider-test-fixtures.ts";

const executeFile = promisify(execFile);
const CLI_ENTRY = fileURLToPath(new URL("./cli.ts", import.meta.url));
const CLI_TRANSPORT = fileURLToPath(new URL("../test/cli-provider-transport.ts", import.meta.url));
const PROMPT = "List all available agent tools";

describe("CLI version", () => {
  it("prints the Kundi version from another package directory", async () => {
    const directory = await createProviderTestDirectory();

    await writeFile(join(directory, "package.json"), '{"version":"9.9.9"}');

    const { stdout, stderr } = await executeFile(process.execPath, [CLI_ENTRY, "version"], {
      cwd: directory,
    });

    expect(stdout).toBe(`${cliManifest.version}\n`);
    expect(stderr).toBe("");
  });
});

describe("CLI mock run", () => {
  it("reads a workspace file and prints the tool round trip without provider access or session files", async () => {
    const directory = await createProviderTestDirectory();
    const configHome = join(directory, "config");
    const configDirectory = join(configHome, "kundi");
    const stateHome = join(directory, "state");

    await mkdir(configDirectory, { recursive: true });
    await writeFile(join(configDirectory, "config.json"), "invalid JSON");
    await mkdir(stateHome);
    await writeFile(join(directory, "example.txt"), "hello world\n");

    const result = await executeFile(
      process.execPath,
      ["--import", CLI_TRANSPORT, CLI_ENTRY, "--mock", "read example.txt"],
      {
        cwd: directory,
        env: {
          ...process.env,
          KUNDI_TEST_TRANSPORT_MODE: "disabled",
          XDG_CONFIG_HOME: configHome,
          XDG_STATE_HOME: stateHome,
        },
      },
    );

    expect(result.stdout).toBe(
      'Prompt: "read example.txt"\n' +
        'Tool: read {"path":"example.txt"} → {"path":"example.txt","content":"hello world\\n","truncated":false}\n' +
        "Answer: Read example.txt (12 bytes).\n" +
        "Stop: completed\n",
    );
    expect(result.stderr).toBe("");
    expect(await readdir(stateHome)).toEqual([]);
  });

  it("reads the path returned by a workspace search", async () => {
    const directory = await createProviderTestDirectory();

    await writeFile(join(directory, "unrelated.txt"), "No match here.\n");
    await writeFile(join(directory, "guide.txt"), "The workspace marker is needle-42.\n");

    const result = await executeFile(
      process.execPath,
      ["--import", CLI_TRANSPORT, CLI_ENTRY, "--mock", "search needle-42"],
      {
        cwd: directory,
        env: { ...process.env, KUNDI_TEST_TRANSPORT_MODE: "disabled" },
      },
    );

    expect(result.stdout.split("\n")).toEqual([
      'Prompt: "search needle-42"',
      'Tool: grep {"pattern":"needle-42"} → {"matches":[{"path":"guide.txt","line":1,"text":"The workspace marker is needle-42."}],"truncated":false}',
      'Tool: read {"path":"guide.txt"} → {"path":"guide.txt","content":"The workspace marker is needle-42.\\n","truncated":false}',
      "Answer: Read guide.txt (35 bytes).",
      "Stop: completed",
      "",
    ]);
    expect(result.stderr).toBe("");
  });
});

describe("CLI provider selection", () => {
  it("uses the last successful login for bare prompts and keeps overrides local to one run", async () => {
    // Arrange
    await savedChatGPTAccount(Date.now() + 3_600_000);
    const directory = await createProviderTestDirectory();
    const configDirectory = join(directory, "config", "kundi");

    await mkdir(configDirectory, { recursive: true });
    await writeFile(join(configDirectory, "config.json"), JSON.stringify({ provider: "openai" }));

    const invoke = (arguments_: readonly string[]) =>
      executeFile(process.execPath, ["--import", CLI_TRANSPORT, CLI_ENTRY, ...arguments_], {
        cwd: directory,
        env: {
          ...process.env,
          KUNDI_TEST_TRANSPORT_MODE: "providers",
          XDG_CONFIG_HOME: join(directory, "config"),
          XAI_API_KEY: "",
        },
      });

    // Act
    const beforeLogin = await invoke([PROMPT]);

    await invoke(["login", "xai"]);
    const afterLogin = await invoke([PROMPT]);
    const override = await invoke(["--provider", "openai", PROMPT]);
    const nextPrompt = await invoke([PROMPT]);
    const literalCommand = await invoke(["--", "version"]);

    // Assert
    expect(beforeLogin.stdout.trim()).toBe("openai");
    expect(afterLogin.stdout.trim()).toBe("xai");
    expect(override.stdout.trim()).toBe("openai");
    expect(nextPrompt.stdout.trim()).toBe("xai");
    expect(literalCommand.stdout.trim()).toBe("xai");
  });
});

describe("CLI configuration", () => {
  it("documents and sets the default provider without contacting a provider", async () => {
    // Arrange
    const directory = await createProviderTestDirectory();
    const configHome = join(directory, "config");
    const configDirectory = join(configHome, "kundi");
    const configFile = join(configDirectory, "config.json");

    await mkdir(configDirectory, { recursive: true });
    await writeFile(
      configFile,
      JSON.stringify({ provider: "openai", models: { openai: "fixture-model" } }),
    );

    const invoke = (arguments_: readonly string[]) =>
      executeFile(process.execPath, ["--import", CLI_TRANSPORT, CLI_ENTRY, ...arguments_], {
        cwd: directory,
        env: {
          ...process.env,
          KUNDI_TEST_TRANSPORT_MODE: "disabled",
          XDG_CONFIG_HOME: configHome,
          XDG_STATE_HOME: join(directory, "state"),
        },
      });

    // Act
    const help = await invoke(["--help"]);
    const configHelp = await invoke(["config", "--help"]);
    const setHelp = await invoke(["config", "set", "--help"]);
    const selected = await invoke(["config", "set", "provider", "xai"]);

    // Assert
    expect(help.stdout).toContain("config   Manage configuration");
    expect(help.stdout).not.toContain("kundi config set provider <openai|xai>");
    expect(help.stdout).toContain("Common commands:\n");
    expect(help.stdout).toContain("Options:\n");
    expect(help.stdout).toContain("--provider PROVIDER");
    expect(help.stderr).toBe("");
    expect(configHelp.stdout).toContain("Commands:\n  set  Set a configuration value");
    expect(configHelp.stdout).toContain("help for config");
    expect(setHelp.stdout).toContain("kundi config set provider <openai|xai>");
    expect(setHelp.stdout).toContain("help for set");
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
