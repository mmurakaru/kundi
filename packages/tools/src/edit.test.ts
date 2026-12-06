import { mkdir, mkdtempDisposable, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createToolRegistry } from "./registry.ts";

const signal = new AbortController().signal;

describe("workspace edit tools", () => {
  it("writes a new file, then edits exactly one matching substring", async () => {
    // Arrange
    await using workspace = await mkdtempDisposable(join(tmpdir(), "kundi-edit-"));
    const tools = await createToolRegistry(workspace.path);
    const path = "src/example.ts";

    // Act
    await tools.run(
      { identifier: "create", name: "write", arguments: { path, content: "const count = 1;\n" } },
      signal,
    );
    const result = await tools.run(
      {
        identifier: "change",
        name: "edit",
        arguments: { path, old_text: "count = 1", new_text: "count = 2" },
      },
      signal,
    );

    // Assert
    expect(result).toEqual({ path });
    await expect(readFile(join(workspace.path, path), "utf8")).resolves.toBe("const count = 2;\n");
  });

  it("leaves an existing file in place when the match is ambiguous", async () => {
    // Arrange
    await using workspace = await mkdtempDisposable(join(tmpdir(), "kundi-edit-"));
    const path = "notes.txt";

    await writeFile(join(workspace.path, path), "repeat\nrepeat\n");
    const tools = await createToolRegistry(workspace.path);

    // Act
    const result = tools.run(
      {
        identifier: "change",
        name: "edit",
        arguments: { path, old_text: "repeat", new_text: "change" },
      },
      signal,
    );

    // Assert
    await expect(result).rejects.toThrow("must match exactly once");
    await expect(readFile(join(workspace.path, path), "utf8")).resolves.toBe("repeat\nrepeat\n");
  });

  it("rejects a write through a directory link that leaves the workspace", async () => {
    // Arrange
    await using workspace = await mkdtempDisposable(join(tmpdir(), "kundi-edit-"));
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
