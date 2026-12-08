import { randomUUID } from "node:crypto";
import type { Stats } from "node:fs";
import { link, lstat, mkdir, open, rename, rm } from "node:fs/promises";
import { basename, dirname, join, relative } from "node:path";
import { z } from "zod";
import { readWorkspaceText, resolveWorkspacePath, workspacePath } from "./paths.ts";
import { defineTool } from "./tool-definition.ts";

const MAXIMUM_WRITE_BYTES = 1024 * 1024;
const TEMPORARY_FILE_MODE = 0o600;
const FILE_PERMISSION_MASK = 0o777;
const DEFAULT_NEW_FILE_MODE = 0o666;

function isMissingFile(error: Error): boolean {
  return "code" in error && error.code === "ENOENT";
}

async function fileInformation(path: string): Promise<Stats | undefined> {
  try {
    const information = await lstat(path);

    if (!information.isFile()) throw new Error("The tool requires a regular file.");

    return information;
  } catch (error) {
    if (error instanceof Error && isMissingFile(error)) return undefined;

    throw error;
  }
}

async function ensureWorkspaceDirectory(root: string, directory: string): Promise<string> {
  try {
    return await resolveWorkspacePath(root, directory);
  } catch (error) {
    if (!(error instanceof Error) || !isMissingFile(error) || directory === root) throw error;

    const parent = await ensureWorkspaceDirectory(root, dirname(directory));
    const target = join(parent, basename(directory));

    await mkdir(target, { recursive: true });

    return resolveWorkspacePath(root, target);
  }
}

function checkWriteSize(content: string): void {
  if (Buffer.byteLength(content) > MAXIMUM_WRITE_BYTES)
    throw new Error("The file would exceed 1 MiB.");
}

async function writeWorkspaceText(
  root: string,
  target: string,
  content: string,
  previous: Stats | undefined,
  signal: AbortSignal,
): Promise<void> {
  signal.throwIfAborted();
  const parent = dirname(target);
  const temporary = join(parent, `.kundi-write-${randomUUID()}`);
  const file = await open(temporary, "wx", TEMPORARY_FILE_MODE);

  try {
    try {
      await file.writeFile(content, { signal });

      await file.chmod(
        previous ? previous.mode & FILE_PERMISSION_MASK : DEFAULT_NEW_FILE_MODE & ~process.umask(),
      );
    } finally {
      await file.close();
    }

    signal.throwIfAborted();

    if ((await resolveWorkspacePath(root, parent)) !== parent) {
      throw new Error("The destination directory changed during the write.");
    }

    if (!previous) {
      await link(temporary, target);

      return;
    }

    const current = await fileInformation(target);

    if (
      !current ||
      current.dev !== previous.dev ||
      current.ino !== previous.ino ||
      current.mtimeMs !== previous.mtimeMs ||
      current.ctimeMs !== previous.ctimeMs ||
      current.size !== previous.size
    ) {
      throw new Error("The file changed during the write. Read it again before retrying.");
    }

    await rename(temporary, target);
  } finally {
    await rm(temporary, { force: true });
  }
}

export function createWriteTool(root: string) {
  return defineTool(
    "write",
    "Create a UTF-8 file or replace the full contents of a regular file in the workspace.",
    z.strictObject({ path: z.string().min(1), content: z.string().max(MAXIMUM_WRITE_BYTES) }),
    async ({ path, content }, signal) => {
      checkWriteSize(content);
      const requestedPath = workspacePath(root, path);

      if (requestedPath === root) throw new Error("write requires a file path.");

      const directory = await ensureWorkspaceDirectory(root, dirname(requestedPath));
      const target = join(directory, basename(requestedPath));
      const previous = await fileInformation(target);

      await writeWorkspaceText(root, target, content, previous, signal);

      return { path: relative(root, target) };
    },
  );
}

export function createEditTool(root: string) {
  return defineTool(
    "edit",
    "Replace one exact occurrence of old_text in an existing UTF-8 file. Read the file first.",
    z.strictObject({
      path: z.string().min(1),
      old_text: z.string().min(1).max(MAXIMUM_WRITE_BYTES),
      new_text: z.string().max(MAXIMUM_WRITE_BYTES),
    }),
    async ({ path, old_text, new_text }, signal) => {
      const requestedPath = workspacePath(root, path);
      const directory = await resolveWorkspacePath(root, dirname(requestedPath));
      const target = workspacePath(root, join(directory, basename(requestedPath)));
      const source = await readWorkspaceText(target, MAXIMUM_WRITE_BYTES, signal);

      if (!source || source.truncated)
        throw new Error("edit requires a UTF-8 file of at most 1 MiB.");

      const { content, information } = source;
      const start = content.indexOf(old_text);

      if (start < 0 || content.indexOf(old_text, start + 1) >= 0) {
        throw new Error("old_text must match exactly once.");
      }

      const updated = content.slice(0, start) + new_text + content.slice(start + old_text.length);

      checkWriteSize(updated);
      await writeWorkspaceText(root, target, updated, information, signal);

      return { path: relative(root, target) };
    },
  );
}
