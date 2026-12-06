import { mkdir, mkdtempDisposable, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createToolRegistry } from "./registry.ts";

const signal = new AbortController().signal;

describe(createToolRegistry, () => {
  it("returns a bounded UTF-8 prefix without splitting a character", async () => {
    // Arrange
    await using workspace = await mkdtempDisposable(join(tmpdir(), "kundi-read-"));
    const prefix = "a".repeat(32 * 1024 - 1);

    await writeFile(join(workspace.path, "README.md"), `${prefix}é remainder`);
    const tools = await createToolRegistry(workspace.path);

    // Act
    const result = await tools.run(
      { identifier: "read", name: "read", arguments: { path: "README.md" } },
      signal,
    );

    // Assert
    expect(result).toEqual({ path: "README.md", content: prefix, truncated: true });
  });

  it("lists immediate directory entries", async () => {
    // Arrange
    await using workspace = await mkdtempDisposable(join(tmpdir(), "kundi-read-"));

    await mkdir(join(workspace.path, "src"));
    await writeFile(join(workspace.path, "README.md"), "project");
    const tools = await createToolRegistry(workspace.path);

    // Act
    const result = await tools.run(
      { identifier: "read", name: "read", arguments: { path: "." } },
      signal,
    );

    // Assert
    expect(result).toEqual({ path: ".", entries: ["README.md", "src/"], truncated: false });
  });

  for (const path of ["../outside.txt", "external-link"]) {
    it(`rejects a workspace escape through ${path}`, async () => {
      // Arrange
      await using directory = await mkdtempDisposable(join(tmpdir(), "kundi-read-"));
      const root = join(directory.path, "workspace");

      await mkdir(root);
      await writeFile(join(directory.path, "outside.txt"), "outside the workspace");
      await symlink(join(directory.path, "outside.txt"), join(root, "external-link"));
      const tools = await createToolRegistry(root);

      // Act
      const result = tools.run({ identifier: "read", name: "read", arguments: { path } }, signal);

      // Assert
      await expect(result).rejects.toThrow("requires a path inside the workspace.");
    });
  }
});
