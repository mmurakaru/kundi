import { opendir } from "node:fs/promises";
import { join } from "node:path";

export const MAXIMUM_MATCHES = 100;
export const MAXIMUM_SEARCH_PATTERN_LENGTH = 1024;
const SKIPPED_DIRECTORIES = new Set([".git", "node_modules"]);

export async function* workspaceFiles(
  directory: string,
  signal: AbortSignal,
): AsyncGenerator<string> {
  const entries = await opendir(directory);

  for await (const entry of entries) {
    signal.throwIfAborted();
    const path = join(directory, entry.name);

    if (entry.isFile()) yield path;

    if (entry.isDirectory() && !SKIPPED_DIRECTORIES.has(entry.name)) {
      yield* workspaceFiles(path, signal);
    }
  }
}
