import { isAbsolute, matchesGlob, relative } from "node:path";
import { z } from "zod";
import { defineTool } from "./tool-definition.ts";
import {
  MAXIMUM_MATCHES,
  MAXIMUM_SEARCH_PATTERN_LENGTH,
  workspaceFiles,
} from "./workspace-files.ts";

const MAXIMUM_GLOB_FILES = 20_000;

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
