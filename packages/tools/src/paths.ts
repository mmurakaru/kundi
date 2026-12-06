import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";

function checkedWorkspacePath(root: string, target: string): string {
  const path = relative(root, target);

  if (path === ".." || path.startsWith(`..${sep}`) || isAbsolute(path)) {
    throw new Error("The tool requires a path inside the workspace.");
  }

  return target;
}

export function workspacePath(root: string, path: string): string {
  return checkedWorkspacePath(root, resolve(root, path));
}

export async function resolveWorkspacePath(root: string, path: string): Promise<string> {
  const target = await realpath(workspacePath(root, path));

  return checkedWorkspacePath(root, target);
}

export async function readWorkspaceText(target: string, maximumBytes: number, signal: AbortSignal) {
  signal.throwIfAborted();
  await using file = await open(
    target,
    constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW,
  );
  const information = await file.stat();

  if (!information.isFile()) throw new Error("The tool requires a regular file.");

  const stream = file.createReadStream({ start: 0, end: maximumBytes, autoClose: false, signal });
  const chunks: Buffer[] = [];

  for await (const chunk of stream) {
    if (!Buffer.isBuffer(chunk)) throw new Error("Could not read the file bytes.");

    chunks.push(chunk);
  }

  const bytes = Buffer.concat(chunks);
  const truncated = bytes.length > maximumBytes;
  const prefix = bytes.subarray(0, maximumBytes);

  if (prefix.includes(0)) return undefined;

  try {
    const content = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(prefix, {
      stream: truncated,
    });

    return { content, truncated, information };
  } catch {
    return undefined;
  }
}
