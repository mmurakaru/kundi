import { mkdir, mkdtempDisposable, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createToolRegistry } from "./registry.ts";

const signal = new AbortController().signal;

describe("workspace glob tool", () => {
  it("finds file paths by pattern without entering dependency directories or links", async () => {
    // Arrange
    await using workspace = await mkdtempDisposable(join(tmpdir(), "kundi-glob-"));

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
});
