import { mkdir, mkdtempDisposable, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createToolRegistry } from "./registry.ts";

const signal = new AbortController().signal;

describe("workspace write tool", () => {
  it("rejects a write through a directory link that leaves the workspace", async () => {
    // Arrange
    await using workspace = await mkdtempDisposable(join(tmpdir(), "kundi-write-"));
    const root = join(workspace.path, "repo");
    const outside = join(workspace.path, "outside");

    await mkdir(root);
    await mkdir(outside);
    await symlink(outside, join(root, "external"));
    const tools = await createToolRegistry(root);

    // Act
    const result = tools.run(
      {
        identifier: "write",
        name: "write",
        arguments: { path: "external/nested/file.txt", content: "text" },
      },
      signal,
    );

    // Assert
    await expect(result).rejects.toThrow("requires a path inside the workspace");
  });
});
