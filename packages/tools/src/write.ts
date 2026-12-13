import { basename, dirname, join, relative } from "node:path";
import { z } from "zod";
import { workspacePath } from "./paths.ts";
import { defineTool } from "./tool-definition.ts";

import {
  checkWriteSize,
  ensureWorkspaceDirectory,
  fileInformation,
  MAXIMUM_WRITE_BYTES,
  writeWorkspaceText,
} from "./workspace-write.ts";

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
