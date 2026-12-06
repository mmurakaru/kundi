import { opendir, stat } from "node:fs/promises";
import { relative } from "node:path";
import { z } from "zod";
import { readWorkspaceText, resolveWorkspacePath } from "./paths.ts";
import { defineTool } from "./tool-definition.ts";

const MAXIMUM_READ_BYTES = 32 * 1024;
const MAXIMUM_DIRECTORY_ENTRIES = 200;

export function createReadTool(root: string) {
  return defineTool(
    "read",
    "Read up to 32 KiB of a UTF-8 file or list immediate entries in a directory such as '.'.",
    z.strictObject({ path: z.string().min(1) }),
    async ({ path }, signal) => {
      const target = await resolveWorkspacePath(root, path);
      const displayPath = relative(root, target) || ".";

      if ((await stat(target)).isDirectory()) {
        const entries: string[] = [];
        const directory = await opendir(target);
        let truncated = false;

        for await (const entry of directory) {
          signal.throwIfAborted();

          if (entries.length === MAXIMUM_DIRECTORY_ENTRIES) {
            truncated = true;
            break;
          }

          entries.push(entry.isDirectory() ? `${entry.name}/` : entry.name);
        }

        return { path: displayPath, entries: entries.toSorted(), truncated };
      }

      const text = await readWorkspaceText(target, MAXIMUM_READ_BYTES, signal);

      if (!text) throw new Error("read requires a UTF-8 text file.");

      return { path: displayPath, content: text.content, truncated: text.truncated };
    },
  );
}
