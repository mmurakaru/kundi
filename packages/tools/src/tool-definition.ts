import { z } from "zod";
import type { Tool, ToolHandler } from "./tool-definition.types.ts";

const TOOL_SCHEMA_TARGET = "openapi-3.0";

export function defineTool<Schema extends z.ZodType>(
  name: string,
  description: string,
  schema: Schema,
  execute: (
    input: z.output<Schema>,
    signal: AbortSignal,
    callId: string,
  ) => ReturnType<ToolHandler>,
): Tool {
  const parameters = z.toJSONSchema(schema, { target: TOOL_SCHEMA_TARGET });
  const strict =
    (parameters.required?.length ?? 0) === Object.keys(parameters.properties ?? {}).length;

  return {
    definition: {
      name,
      description,
      parameters,
      strict,
    },
    run(call: Parameters<ToolHandler>[0], signal: AbortSignal) {
      signal.throwIfAborted();
      const input = schema.safeParse(call.arguments);

      if (!input.success) throw new Error(`Invalid arguments for ${name}.`);

      return execute(input.data, signal, call.id);
    },
  };
}
