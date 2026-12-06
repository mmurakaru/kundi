import { mkdir, mkdtempDisposable, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createToolRegistry } from "./registry.ts";

const signal = new AbortController().signal;

describe("workspace search tools", () => {
  it("finds file paths by pattern without entering dependency directories or links", async () => {
    // Arrange
    await using workspace = await mkdtempDisposable(join(tmpdir(), "kundi-search-"));

    await mkdir(join(workspace.path, "src"));
    await mkdir(join(workspace.path, "node_modules"));
    await writeFile(join(workspace.path, "src", "app.ts"), "");
    await writeFile(join(workspace.path, "node_modules", "dependency.ts"), "");
    await symlink(join(workspace.path, "src"), join(workspace.path, "linked"));

    const tools = await createToolRegistry(workspace.path);

    // Act
    const result = await tools.run(
      { identifier: "find", name: "glob", arguments: { pattern: "**/*.ts" } },
      signal,
    );

    // Assert
    expect(result).toEqual({ paths: ["src/app.ts"], truncated: false });
  });

  it("reports line numbers for literal matches within a selected subtree", async () => {
    // Arrange
    await using workspace = await mkdtempDisposable(join(tmpdir(), "kundi-search-"));

    await mkdir(join(workspace.path, "src"));
    await writeFile(join(workspace.path, "README.md"), "x.y");
    await writeFile(join(workspace.path, "src", "app.ts"), "xay\nx.y\n");
    const tools = await createToolRegistry(workspace.path);

    // Act
    const result = await tools.run(
      {
        identifier: "search",
        name: "grep",
        arguments: { pattern: "x.y", path: "src" },
      },
      signal,
    );

    // Assert
    expect(result).toEqual({
      matches: [{ path: "src/app.ts", line: 2, text: "x.y" }],
      truncated: false,
    });
  });
});
