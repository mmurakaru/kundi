import type { AgentLoopOptions } from "@kundi/agent";
import OpenAI from "openai";
import type {
  ResponseInput,
  ResponseInputItem,
  ResponseOutputItem,
  ResponseUsage,
} from "openai/resources/responses/responses";
import { z } from "zod";
import type { ToolDefinition } from "@kundi/tools";

const functionArguments = z
  .string()
  .transform((value) => {
    try {
      return JSON.parse(value);
    } catch {
      return null;
    }
  })
  .pipe(z.json());

function isReplayableItem(
  item: ResponseOutputItem,
): item is Extract<ResponseInputItem, ResponseOutputItem> {
  return item.type === "message" || item.type === "reasoning" || item.type === "function_call";
}

function modelUsage(usage: ResponseUsage | undefined) {
  if (!usage) return {};

  const cachedInputTokens = usage.input_tokens_details?.cached_tokens;

  return {
    usage: {
      inputTokens: usage.input_tokens,
      outputTokens: usage.output_tokens,
      ...(cachedInputTokens !== undefined && { cachedInputTokens }),
    },
  };
}

export function responsesModel(
  baseURL: string,
  apiKey: string,
  model: string,
  toolDefinitions: readonly ToolDefinition[],
): AgentLoopOptions["model"] {
  const client = new OpenAI({
    apiKey,
    baseURL,
    maxRetries: 0,
    logLevel: "off",
    adminAPIKey: null,
    defaultHeaders: { Authorization: `Bearer ${apiKey}` },
    organization: null,
    project: null,
    fetchOptions: { redirect: "error" },
  });

  const outputByCall = new Map<string, ResponseInput>();

  return {
    async streamResponse({ messages, signal, onText }) {
      const input = messages.flatMap<ResponseInputItem>((message) => {
        if (message.role === "tool") {
          return {
            type: "function_call_output",
            call_id: message.callIdentifier,
            output: JSON.stringify(message.result),
          };
        }

        if (message.role === "assistant" && message.toolCalls[0]) {
          const output = outputByCall.get(message.toolCalls[0].identifier);

          if (output) return output;

          const replay: ResponseInput = [];

          if (message.text) replay.push({ role: "assistant", content: message.text });

          for (const call of message.toolCalls) {
            replay.push({
              type: "function_call",
              call_id: call.identifier,
              name: call.name,
              arguments: JSON.stringify(call.arguments),
            });
          }

          return replay;
        }

        return { role: message.role, content: message.text };
      });

      try {
        const stream = await client.responses.create(
          {
            model,
            input,
            store: false,
            stream: true,
            include: ["reasoning.encrypted_content"],
            tools: toolDefinitions.map((definition) => ({ type: "function", ...definition })),
          },
          { signal },
        );
        let text = "";

        for await (const event of stream) {
          if (event.type === "response.output_text.delta") {
            text += event.delta;
            onText(event.delta);
          }

          if (event.type === "response.completed") {
            const output = event.response.output.filter(isReplayableItem);
            const calls = output.flatMap((item) => {
              if (item.type !== "function_call") return [];

              const parsed = functionArguments.safeParse(item.arguments);

              return [
                {
                  identifier: item.call_id,
                  name: item.name,
                  arguments: parsed.success ? parsed.data : null,
                },
              ];
            });
            const firstCall = calls[0];

            const usage = modelUsage(event.response.usage);

            if (!firstCall) return { kind: "completed", text, ...usage };

            outputByCall.set(firstCall.identifier, output);

            return { kind: "tool_calls", text, calls, ...usage };
          }

          if (
            event.type === "response.incomplete" &&
            event.response.incomplete_details?.reason === "max_output_tokens"
          ) {
            return { kind: "output_limit", text, ...modelUsage(event.response.usage) };
          }

          if (
            event.type === "response.failed" ||
            event.type === "response.incomplete" ||
            event.type === "error"
          ) {
            throw new Error("The provider could not complete its response.");
          }
        }
      } catch (error) {
        if (error instanceof OpenAI.APIConnectionTimeoutError) {
          throw new Error("Model request timed out.", { cause: error });
        }

        if (error instanceof OpenAI.APIConnectionError) {
          throw new Error("Could not connect to the model provider.", { cause: error });
        }

        if (error instanceof OpenAI.APIError) {
          throw new Error(
            error.status ? `Model request failed (HTTP ${error.status}).` : "Model request failed.",
            { cause: error },
          );
        }

        throw error;
      }

      signal.throwIfAborted();
      throw new Error("The model stream ended before completion.");
    },
  };
}
