import { realpath } from "node:fs/promises";
import { createEditTool } from "./edit.ts";
import { createGlobTool } from "./glob.ts";
import { createGrepTool } from "./grep.ts";
import { createReadTool } from "./read.ts";
import { createShellTool, type ShellApproval } from "./shell.ts";
import type { ToolDefinition, ToolHandler } from "./tool-definition.types.ts";
import { createWebSearchTool } from "./web-search.ts";
import type { SearchProvider, WebSearchOptions } from "./web-search.types.ts";
import { createWriteTool } from "./write.ts";

export { webSearchQuery } from "./web-search.ts";
export type { SearchProvider, ShellApproval, ToolDefinition };

type ToolRegistryOptions = {
  readonly approveShell?: ShellApproval | undefined;
  readonly webSearch?: WebSearchOptions;
};

export async function createToolRegistry(
  workingDirectory: string,
  { approveShell, webSearch }: ToolRegistryOptions = {},
): Promise<{
  definitions: readonly ToolDefinition[];
  run: ToolHandler;
}> {
  const root = await realpath(workingDirectory);
  const tools = [
    createReadTool(root),
    createGlobTool(root),
    createGrepTool(root),
    createEditTool(root),
    createWriteTool(root),
    createWebSearchTool(webSearch),
  ];

  if (approveShell) tools.push(createShellTool(root, approveShell));

  const handlers = new Map(tools.map((tool) => [tool.definition.name, tool.run]));

  return {
    definitions: tools.map((tool) => tool.definition),
    async run(call, signal) {
      const run = handlers.get(call.name);

      if (!run) throw new Error(`Unknown tool: ${call.name}`);

      return run(call, signal);
    },
  };
}
