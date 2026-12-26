import { mkdtempDisposable, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createToolRegistry } from "./registry.ts";

const signal = new AbortController().signal;

describe("workspace shell tool", () => {
  it("runs an approved command in the workspace and returns its output", async () => {
    // Arrange
    await using workspace = await mkdtempDisposable(join(tmpdir(), "kundi-shell-"));
    const approve = vi.fn(async () => true);
    const tools = await createToolRegistry(workspace.path, { approveShell: approve });
    const command = "printf 'check done'";

    // Act
    const result = await tools.run({ id: "check", name: "shell", arguments: { command } }, signal);

    // Assert
    expect(approve).toHaveBeenCalledOnce();
    expect(result).toEqual({ exitCode: 0, stdout: "check done", stderr: "", truncated: false });
  });

  it("does not execute a command that the user declined", async () => {
    // Arrange
    await using workspace = await mkdtempDisposable(join(tmpdir(), "kundi-shell-"));
    const approve = vi.fn(async () => false);
    const tools = await createToolRegistry(workspace.path, { approveShell: approve });

    // Act
    const result = tools.run(
      {
        id: "check",
        name: "shell",
        arguments: { command: "touch declined.txt" },
      },
      signal,
    );

    // Assert
    await expect(result).rejects.toThrow("Shell command was declined.");
    await expect(stat(join(workspace.path, "declined.txt"))).rejects.toMatchObject({
      code: "ENOENT",
    });
  });
});
