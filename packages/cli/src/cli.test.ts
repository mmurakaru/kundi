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

describe("CLI models", () => {
  it("shows usage and rejects prompt options before reading configuration", async () => {
    const directory = await createProviderTestDirectory();

    await mkdir(join(directory, "kundi"));
    await writeFile(join(directory, "kundi", "config.json"), "invalid JSON");

    const invoke = (...commandArguments: string[]) =>
      executeFile(process.execPath, [CLI_ENTRY, "models", ...commandArguments], {
        env: { ...process.env, XDG_CONFIG_HOME: directory, XDG_STATE_HOME: directory },
      });

    expect((await invoke("--help")).stdout).toContain("kundi models [--provider <openai|xai>]");
    await expect(invoke("--model", "other")).rejects.toMatchObject({
      stderr: "kundi: Usage: kundi models [--provider <openai|xai>]\n",
    });
  });

  it("lists visible models and marks the saved default", async () => {
    await savedChatGPTAccount(Date.now() + 3_600_000);
    const directory = await createProviderTestDirectory();
    const configDirectory = join(directory, "kundi");

    await mkdir(configDirectory);
    await writeFile(
      join(configDirectory, "config.json"),
      JSON.stringify({ provider: "xai", models: { openai: "fixture-model" } }),
    );

    const invoke = (...commandArguments: string[]) =>
      executeFile(process.execPath, ["--import", CLI_TRANSPORT, CLI_ENTRY, ...commandArguments], {
        cwd: directory,
        env: {
          ...process.env,
          KUNDI_TEST_TRANSPORT_MODE: "providers",
          XDG_CONFIG_HOME: directory,
          XAI_API_KEY: "test-grok",
        },
      });

    const override = await invoke("models", "--provider", "openai");
    const result = await invoke("models");

    expect(result.stdout).toBe("grok-4.7 (default)\nfixture-grok\n");

    expect(override.stdout).toBe("fixture-model (default)\ngpt-6.3-astra\n");
    expect(result.stderr).toBe("");

    await writeFile(
      join(configDirectory, "config.json"),
      JSON.stringify({ models: { xai: "custom-model" } }),
    );

    const missing = await invoke("models", "--provider", "xai");

    expect(missing.stdout).toBe("grok-4.7\nfixture-grok\n");
    expect(missing.stderr).toBe("Default model custom-model is not listed by xai.\n");
  });
});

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
  it("prints a single JSON transcript with the tool request, result and final answer", async () => {
    const directory = await createProviderTestDirectory();
    const content = 'First line\n"Second line"\n';

    await writeFile(join(directory, "example.txt"), content);
    const { stdout, stderr } = await executeFile(
      process.execPath,
      [CLI_ENTRY, "mock", "read", "example.txt", "--json"],
      { cwd: directory },
    );

    expect(JSON.parse(stdout)).toMatchObject({
      messages: [
        { role: "user", text: "example.txt" },
        { role: "assistant", toolCalls: [{ name: "read", arguments: { path: "example.txt" } }] },
        { role: "tool", result: { kind: "success", output: { content } } },
        { role: "assistant", text: expect.stringContaining("Read example.txt") },
      ],
      result: { kind: "completed" },
    });
    expect(stderr).toBe("");
  });

  it("lists mock commands and shows options for the selected command", async () => {
    const group = await executeFile(process.execPath, [CLI_ENTRY, "mock", "--help"]);
    const search = await executeFile(process.execPath, [CLI_ENTRY, "mock", "search", "--help"]);
    const read = await executeFile(process.execPath, [CLI_ENTRY, "mock", "read", "--help"]);

    expect(read.stdout).not.toContain("--glob");
    expect(group.stdout).toContain("kundi mock [command] [options]");
    expect(group.stdout).toContain("search");
    expect(search.stdout).toContain(
      'kundi mock search "<text>" [--glob "<pattern>"] [--path "<path>"] [--json]',
    );
    expect(search.stdout).toContain("--glob PATTERN");
    expect(search.stdout).toContain("--path PATH");
  });

  it("rejects conflicting search filters", async () => {
    await expect(
      executeFile(process.execPath, [
        CLI_ENTRY,
        "mock",
        "search",
        "hello",
        "--path",
        "src",
        "--glob",
        "*.ts",
      ]),
    ).rejects.toMatchObject({ code: 1, stderr: "kundi: Use either --glob or --path.\n" });
  });

  it.each(["docs", "docs/guide.md"])("restricts the search to %s", async (path) => {
    const directory = await createProviderTestDirectory();

    await mkdir(join(directory, "docs"));
    await writeFile(join(directory, "outside.md"), "needle");
    await writeFile(join(directory, "docs", "guide.md"), "needle");

    const { stdout } = await executeFile(
      process.execPath,
      [CLI_ENTRY, "mock", "search", "needle", "--path", path, "--json"],
      { cwd: directory },
    );

    expect(JSON.parse(stdout)).toMatchObject({
      messages: [
        { role: "user" },
        { toolCalls: [{ name: "grep", arguments: { pattern: "needle", path } }] },
        { result: { output: { matches: [{ path: "docs/guide.md" }] } } },
        { toolCalls: [{ name: "read", arguments: { path: "docs/guide.md" } }] },
        { result: { output: { content: "needle" } } },
        { text: expect.stringContaining("Read docs/guide.md") },
      ],
      result: { kind: "completed" },
    });
  });

  it.each([["mock", "read", "README.md"], ["Hello"]])(
    "rejects a glob filter outside mock search for %s",
    async (...command) => {
      await expect(
        executeFile(process.execPath, [CLI_ENTRY, ...command, "--glob", "*.md"]),
      ).rejects.toMatchObject({ code: 1, stderr: "kundi: --glob requires mock search.\n" });
    },
  );

  it("rejects a blank glob pattern", async () => {
    await expect(
      executeFile(process.execPath, [CLI_ENTRY, "mock", "search", "hello", "--glob", "  "]),
    ).rejects.toMatchObject({ code: 1, stderr: "kundi: --glob requires a file pattern.\n" });
  });

  it("requires a separate scenario and input", async () => {
    await expect(
      executeFile(process.execPath, [CLI_ENTRY, "mock", "read README.md"]),
    ).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining("Usage: kundi mock"),
    });
  });

  it("keeps glob expressions in the search text literal", async () => {
    const directory = await createProviderTestDirectory();
    const text = "hello in **/*.md";

    await writeFile(join(directory, "notes.txt"), text);
    const { stdout } = await executeFile(process.execPath, [CLI_ENTRY, "mock", "search", text], {
      cwd: directory,
    });

    expect(stdout).toContain("Answer: Read notes.txt");
  });

  it("requires mock mode for JSON output", async () => {
    await expect(
      executeFile(process.execPath, [CLI_ENTRY, "--json", "Hello"]),
    ).rejects.toMatchObject({
      stderr: "kundi: --json requires the mock command.\n",
    });
  });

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
      ["--import", CLI_TRANSPORT, CLI_ENTRY, "mock", "read", "example.txt"],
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
      'Prompt: "example.txt"\n' +
        'Tool: read {"path":"example.txt"} → {"path":"example.txt","content":"hello world\\n","truncated":false}\n' +
        "Answer: Read example.txt (12 bytes).\n" +
        "Stop: completed\n",
    );
    expect(result.stderr).toBe("");
    expect(await readdir(stateHome)).toEqual([]);
  });

  it("finds file paths by glob pattern without reading their contents", async () => {
    const directory = await createProviderTestDirectory();

    await writeFile(join(directory, "guide.md"), "Guide");
    await writeFile(join(directory, "notes.txt"), "guide.md");

    const { stdout } = await executeFile(process.execPath, [CLI_ENTRY, "mock", "glob", "*.md"], {
      cwd: directory,
    });

    expect(stdout.split("\n")).toEqual([
      'Prompt: "*.md"',
      'Tool: glob {"pattern":"*.md"} → {"paths":["guide.md"],"truncated":false}',
      "Answer: Found 1 matching file.",
      "Stop: completed",
      "",
    ]);
  });

  it("reports truncated glob results in the JSON transcript", async () => {
    const directory = await createProviderTestDirectory();

    await Promise.all(
      Array.from({ length: 101 }, (_, index) => writeFile(join(directory, `${index}.md`), "")),
    );

    const { stdout } = await executeFile(
      process.execPath,
      [CLI_ENTRY, "mock", "glob", "*.md", "--json"],
      { cwd: directory },
    );

    expect(JSON.parse(stdout)).toMatchObject({
      messages: [
        { role: "user" },
        { toolCalls: [{ name: "glob" }] },
        { result: { output: { paths: { length: 100 }, truncated: true } } },
        { text: "Found 100 matching files (truncated)." },
      ],
      result: { kind: "completed" },
    });
  });

  it("searches only the paths returned by glob and reads the first content match", async () => {
    const directory = await createProviderTestDirectory();

    await mkdir(join(directory, "docs"));
    await writeFile(join(directory, "other.txt"), "needle");
    await writeFile(join(directory, "about.ts"), "unrelated");
    await writeFile(join(directory, "docs", "guide.ts"), "needle");

    const { stdout } = await executeFile(
      process.execPath,
      [CLI_ENTRY, "mock", "search", "needle", "--glob", "**/*.ts", "--json"],
      { cwd: directory },
    );

    const paths = ["about.ts", "docs/guide.ts"];

    expect(JSON.parse(stdout)).toMatchObject({
      messages: [
        { role: "user" },
        { toolCalls: [{ name: "glob", arguments: { pattern: "**/*.ts" } }] },
        { result: { output: { paths } } },
        { toolCalls: [{ name: "grep", arguments: { pattern: "needle", paths } }] },
        { result: { output: { matches: [{ path: "docs/guide.ts" }] } } },
        { toolCalls: [{ name: "read", arguments: { path: "docs/guide.ts" } }] },
        { result: { output: { content: "needle" } } },
        { text: expect.stringContaining("Read docs/guide.ts") },
      ],
      result: { kind: "completed" },
    });
  });

  it("reads the path returned by a workspace search", async () => {
    const directory = await createProviderTestDirectory();

    await writeFile(join(directory, "unrelated.txt"), "No match here.\n");
    await writeFile(join(directory, "guide.txt"), "The workspace marker is needle-42.\n");

    const result = await executeFile(
      process.execPath,
      ["--import", CLI_TRANSPORT, CLI_ENTRY, "mock", "search", "needle-42"],
      {
        cwd: directory,
        env: { ...process.env, KUNDI_TEST_TRANSPORT_MODE: "disabled" },
      },
    );

    expect(result.stdout.split("\n")).toEqual([
      'Prompt: "needle-42"',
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
  it.each([{ provider: "constructor" }, { models: { openai: "" } }, { models: [] }])(
    "rejects invalid saved settings before selecting a model: %j",
    async (settings) => {
      const directory = await createProviderTestDirectory();

      await mkdir(join(directory, "kundi"));
      await writeFile(join(directory, "kundi", "config.json"), JSON.stringify(settings));

      await expect(
        executeFile(process.execPath, [CLI_ENTRY, "models"], {
          env: { ...process.env, XDG_CONFIG_HOME: directory, XDG_STATE_HOME: directory },
        }),
      ).rejects.toMatchObject({ code: 1, stderr: "kundi: Invalid Kundi configuration.\n" });
    },
  );

  it("uses the last successful login for bare prompts and keeps overrides local to one run", async () => {
    // Arrange
    await savedChatGPTAccount(Date.now() + 3_600_000);
    const directory = await createProviderTestDirectory();
    const configDirectory = join(directory, "config", "kundi");

    await mkdir(configDirectory, { recursive: true });
    await writeFile(join(configDirectory, "config.json"), JSON.stringify({ provider: "openai" }));

    const invoke = (commandArguments: readonly string[]) =>
      executeFile(process.execPath, ["--import", CLI_TRANSPORT, CLI_ENTRY, ...commandArguments], {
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
  it(
    "saves prompt alignment, model provider and search settings independently",
    { timeout: 15_000 },
    async () => {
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

      const invoke = (commandArguments: readonly string[]) =>
        executeFile(process.execPath, ["--import", CLI_TRANSPORT, CLI_ENTRY, ...commandArguments], {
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
      const search = await invoke(["config", "set", "search", "parallel"]);
      const alignment = await invoke(["config", "set", "prompt-alignment", "left"]);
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
      expect(setHelp.stdout).toContain("kundi config set search <exa|parallel>");
      expect(search.stdout).toBe("parallel\n");
      expect(alignment.stdout).toBe("left\n");
      expect(selected.stdout).toBe("xai\n");
      await expect(invoke(["config", "set", "search", "auto"])).rejects.toMatchObject({ code: 1 });
      await expect(invoke(["config", "set", "search", "off"])).rejects.toMatchObject({ code: 1 });
      await expect(invoke(["config", "set", "prompt-alignment", "center"])).rejects.toMatchObject({
        code: 1,
      });
      expect(JSON.parse(await readFile(configFile, "utf8"))).toEqual({
        promptAlignment: "left",
        search: "parallel",
        provider: "xai",
        models: { openai: "fixture-model" },
      });
      await expect(invoke(["config", "set", "provider", "invalid"])).rejects.toMatchObject({
        code: 1,
      });
      await invoke(["config", "set", "search", "exa"]);
      expect(JSON.parse(await readFile(configFile, "utf8"))).toMatchObject({
        provider: "xai",
        search: "exa",
      });
    },
  );
});
