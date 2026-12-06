import type { AgentLoopOptions } from "@kundi/agent";
import type { z } from "zod";

export type ToolHandler = AgentLoopOptions["tools"]["run"];
export type ToolDefinition = {
  readonly name: string;
  readonly description: string;
  readonly strict: boolean;
  readonly parameters: z.core.JSONSchema.JSONSchema;
};

export type Tool = { definition: ToolDefinition; run: ToolHandler };
