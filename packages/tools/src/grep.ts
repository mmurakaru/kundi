import { stat } from "node:fs/promises";
import { relative } from "node:path";
import { z } from "zod";
import { readWorkspaceText, resolveWorkspacePath } from "./paths.ts";
import { defineTool } from "./tool-definition.ts";
import {
  MAXIMUM_MATCHES,
  MAXIMUM_SEARCH_PATTERN_LENGTH,
  workspaceFiles,
} from "./workspace-files.ts";

const MAXIMUM_SEARCH_BYTES = 16 * 1024 * 1024;
const MAXIMUM_SEARCH_FILE_BYTES = 256 * 1024;
const MAXIMUM_LINE_LENGTH = 512;

async function searchFiles(root: string, path: string, signal: AbortSignal) {
  const target = await resolveWorkspacePath(root, path);

  return (await stat(target)).isDirectory() ? workspaceFiles(target, signal) : [target];
}

export function createGrepTool(root: string) {
  return defineTool(
    "grep",
    "Search UTF-8 files for a literal substring and return matching paths and line numbers. Use path for a file or directory, or paths for a list of workspace files.",
    z.strictObject({
      pattern: z.string().min(1).max(MAXIMUM_SEARCH_PATTERN_LENGTH),
      path: z.string().min(1).optional(),
      paths: z.array(z.string().min(1)).min(1).max(MAXIMUM_MATCHES).optional(),
    }),
    async ({ pattern, path, paths }, signal) => {
      if (path !== undefined && paths !== undefined) {
        throw new Error("Specify either path or paths for grep.");
      }

      const files = paths ?? (await searchFiles(root, path ?? ".", signal));
      const matches: { path: string; line: number; text: string }[] = [];
      let truncated = false;
      let remainingBytes = MAXIMUM_SEARCH_BYTES;

      for await (const filePath of files) {
        const resolvedFilePath = await resolveWorkspacePath(root, filePath);
        const bytes = Math.min((await stat(resolvedFilePath)).size, MAXIMUM_SEARCH_FILE_BYTES);

        if (bytes > remainingBytes) return { matches, truncated: true };

        remainingBytes -= bytes;
        const text = await readWorkspaceText(resolvedFilePath, MAXIMUM_SEARCH_FILE_BYTES, signal);

        if (!text) continue;

        truncated ||= text.truncated;
        const lines = text.content.split(/\r?\n/);

        for (const [index, line] of lines.entries()) {
          const start = line.indexOf(pattern);

          if (start < 0) continue;

          if (matches.length === MAXIMUM_MATCHES) return { matches, truncated: true };

          const previewStart = Math.max(0, start - 80);

          matches.push({
            path: relative(root, resolvedFilePath),
            line: index + 1,
            text: line.slice(previewStart, previewStart + MAXIMUM_LINE_LENGTH),
          });
        }
      }

      return { matches, truncated };
    },
  );
}
