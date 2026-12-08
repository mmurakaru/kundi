import { opendir, stat } from "node:fs/promises";
import { isAbsolute, join, matchesGlob, relative } from "node:path";
import { z } from "zod";
import { readWorkspaceText, resolveWorkspacePath } from "./paths.ts";
import { defineTool } from "./tool-definition.ts";

const MAXIMUM_MATCHES = 100;
const MAXIMUM_GLOB_FILES = 20_000;
const MAXIMUM_SEARCH_BYTES = 16 * 1024 * 1024;
const MAXIMUM_SEARCH_FILE_BYTES = 256 * 1024;
const MAXIMUM_LINE_LENGTH = 512;
const MAXIMUM_SEARCH_PATTERN_LENGTH = 1024;
const SKIPPED_DIRECTORIES = new Set([".git", "node_modules"]);

async function* workspaceFiles(directory: string, signal: AbortSignal): AsyncGenerator<string> {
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

export function createGlobTool(root: string) {
  return defineTool(
    "glob",
    "Find workspace file paths matching a relative glob pattern, such as '**/*.test.ts'.",
    z.strictObject({ pattern: z.string().min(1).max(MAXIMUM_SEARCH_PATTERN_LENGTH) }),
    async ({ pattern }, signal) => {
      if (isAbsolute(pattern) || pattern.split("/").includes("..")) {
        throw new Error("glob requires a workspace-relative pattern.");
      }

      const paths: string[] = [];
      let scanned = 0;

      for await (const target of workspaceFiles(root, signal)) {
        const path = relative(root, target);

        if (++scanned > MAXIMUM_GLOB_FILES) return { paths: paths.toSorted(), truncated: true };

        if (!matchesGlob(path, pattern)) continue;

        if (paths.length === MAXIMUM_MATCHES) return { paths: paths.toSorted(), truncated: true };

        paths.push(path);
      }

      return { paths: paths.toSorted(), truncated: false };
    },
  );
}

export function createGrepTool(root: string) {
  return defineTool(
    "grep",
    "Search UTF-8 files for a literal substring and return matching paths and line numbers. Optionally select a workspace file or directory.",
    z.strictObject({
      pattern: z.string().min(1).max(MAXIMUM_SEARCH_PATTERN_LENGTH),
      path: z.string().min(1).optional(),
    }),
    async ({ pattern, path }, signal) => {
      const searchPath = await resolveWorkspacePath(root, path ?? ".");
      const matches: { path: string; line: number; text: string }[] = [];
      const files = (await stat(searchPath)).isDirectory()
        ? workspaceFiles(searchPath, signal)
        : [searchPath];
      let truncated = false;
      let remainingBytes = MAXIMUM_SEARCH_BYTES;

      for await (const candidate of files) {
        const file = await resolveWorkspacePath(root, candidate);
        const bytes = Math.min((await stat(file)).size, MAXIMUM_SEARCH_FILE_BYTES);

        if (bytes > remainingBytes) return { matches, truncated: true };

        remainingBytes -= bytes;
        const text = await readWorkspaceText(file, MAXIMUM_SEARCH_FILE_BYTES, signal);

        if (!text) continue;

        truncated ||= text.truncated;
        const lines = text.content.split(/\r?\n/);

        for (const [index, line] of lines.entries()) {
          const start = line.indexOf(pattern);

          if (start < 0) continue;

          if (matches.length === MAXIMUM_MATCHES) return { matches, truncated: true };

          const previewStart = Math.max(0, start - 80);

          matches.push({
            path: relative(root, file),
            line: index + 1,
            text: line.slice(previewStart, previewStart + MAXIMUM_LINE_LENGTH),
          });
        }
      }

      return { matches, truncated };
    },
  );
}
