import { basename, dirname, join, relative } from "node:path";
import { z } from "zod";
import { readWorkspaceText, resolveWorkspacePath, workspacePath } from "./paths.ts";
import { defineTool } from "./tool-definition.ts";

import { checkWriteSize, MAXIMUM_WRITE_BYTES, writeWorkspaceText } from "./workspace-write.ts";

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
