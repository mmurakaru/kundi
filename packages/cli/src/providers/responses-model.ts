import type { AgentLoopOptions, AgentModelFailure } from "@kundi/agent";
import OpenAI, { APIError } from "openai";
import type {
  Response,
  ResponseErrorEvent,
  ResponseFailedEvent,
  ResponseIncompleteEvent,
  ResponseInput,
  ResponseStreamEvent,
  ResponseInputItem,
  ResponseOutputItem,
} from "openai/resources/responses/responses";
import { z } from "zod";
import type { ToolDefinition } from "@kundi/tools";
import { OPENAI_RESOURCE } from "./openai-oauth.ts";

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

function reconcileText(
  output: ResponseOutputItem[],
  streamed: string,
  onText: (text: string) => void,
) {
  const parts: string[] = [];

  for (const item of output) {
    if (item.type !== "message") continue;

    for (const part of item.content) {
      if (part.type === "output_text") parts.push(part.text);
    }
  }

  if (!parts.length) return streamed;

  const finalText = parts.join("");

  if (finalText.length > streamed.length && finalText.startsWith(streamed))
    onText(finalText.slice(streamed.length));

  return finalText;
}

const diagnosticIdentifier = z.string().min(1);

function modelRequestFailure(error: APIError): AgentModelFailure {
  if (error instanceof OpenAI.APIConnectionTimeoutError) {
    return { kind: "failed", message: "Model request timed out." };
  }

  if (error instanceof OpenAI.APIConnectionError) {
    return { kind: "failed", message: "Could not connect to the model provider." };
  }

  const message = error.status
    ? `Model request failed (HTTP ${error.status}).`
    : "Model request failed.";

  return modelFailure(message, error.code, error.requestID, error.type);
}

function modelFailure(
  message: string,
  providerCode: string | null | undefined,
  providerRequestId: string | null | undefined,
  providerType?: string,
): AgentModelFailure {
  const code = diagnosticIdentifier.safeParse(providerCode).data;
  const type = diagnosticIdentifier.safeParse(providerType).data;
  const requestId = diagnosticIdentifier.safeParse(providerRequestId).data;

  if (!code && !type && !requestId) return { kind: "failed", message };

  return {
    kind: "failed",
    message,
    error: { ...(code && { code }), ...(type && { type }), ...(requestId && { requestId }) },
  };
}

function streamFailure(
  event: ResponseErrorEvent | ResponseFailedEvent | ResponseIncompleteEvent,
  requestId: string | null,
) {
  const message = "The provider could not complete its response.";

  if (event.type === "error") return modelFailure(message, event.code, requestId);

  return {
    ...modelFailure(message, event.response.error?.code, requestId),
    ...modelUsage(event.response),
  };
}

function modelUsage({ usage, prompt_cache_diagnostics: diagnostics }: Response) {
  if (!usage) return {};

  const cachedInputTokens = usage.input_tokens_details?.cached_tokens;
  const cacheWriteTokens = usage.input_tokens_details?.cache_write_tokens;
  const promptCacheDiagnostics =
    diagnostics?.type === "cache_miss"
      ? {
          type: diagnostics.type,
          reason: diagnostics.reason,
          cacheMissedTokens: diagnostics.cache_missed_tokens,
          ...(diagnostics.comparison_reusable_tokens !== undefined && {
            comparisonReusableTokens: diagnostics.comparison_reusable_tokens,
          }),
        }
      : diagnostics;

  return {
    usage: {
      inputTokens: usage.input_tokens,
      outputTokens: usage.output_tokens,
      ...(cachedInputTokens !== undefined && { cachedInputTokens }),
      ...(cacheWriteTokens !== undefined && { cacheWriteTokens }),
      ...(promptCacheDiagnostics && { promptCacheDiagnostics }),
    },
  };
}

export type ReasoningOptions = {
  effort: "medium" | "high" | undefined;
  onEffort: (value: string) => void;
};

function reportEffort(event: ResponseStreamEvent, reasoning?: ReasoningOptions) {
  if (event.type === "response.created" || event.type === "response.completed") {
    const effort = event.response.reasoning?.effort;

    if (effort) reasoning?.onEffort(effort);
  }
}

export function responsesModel(
  baseURL: string,
  apiKey: string,
  model: string,
  toolDefinitions: readonly ToolDefinition[],
  reasoning?: ReasoningOptions,
): AgentLoopOptions["model"] {
  const effort = reasoning?.effort;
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
  let comparisonResponseId: string | undefined;

  return {
    async streamResponse({ messages, signal, onText }) {
      const input = messages.flatMap<ResponseInputItem>((message) => {
        if (message.role === "tool") {
          return {
            type: "function_call_output",
            call_id: message.callId,
            output: JSON.stringify(message.result),
          };
        }

        if (message.role === "assistant" && message.toolCalls[0]) {
          const output = outputByCall.get(message.toolCalls[0].id);

          if (output) return output;

          const replay: ResponseInput = [];

          if (message.text) replay.push({ role: "assistant", content: message.text });

          for (const call of message.toolCalls) {
            replay.push({
              type: "function_call",
              call_id: call.id,
              name: call.name,
              arguments: JSON.stringify(call.arguments),
            });
          }

          return replay;
        }

        return { role: message.role, content: message.text };
      });

      try {
        const { data: stream, request_id: requestId } = await client.responses
          .create(
            {
              model,
              input,
              store: false,
              stream: true,
              ...(effort && { reasoning: { effort } }),
              ...(comparisonResponseId &&
                messages.at(-1)?.role === "tool" && {
                  prompt_cache_options: { comparison_response_id: comparisonResponseId },
                }),
              include: ["reasoning.encrypted_content"],
              tools: toolDefinitions.map((definition) => ({ type: "function", ...definition })),
            },
            { signal },
          )
          .withResponse();
        let text = "";

        for await (const event of stream) {
          reportEffort(event, reasoning);

          if (event.type === "response.output_text.delta") {
            text += event.delta;
            onText(event.delta);
          }

          if (event.type === "response.completed") {
            const finalText = reconcileText(event.response.output, text, onText);
            const output = event.response.output.filter(isReplayableItem);
            const calls = output.flatMap((item) => {
              if (item.type !== "function_call") return [];

              const parsed = functionArguments.safeParse(item.arguments);

              return [
                {
                  id: item.call_id,
                  name: item.name,
                  arguments: parsed.success ? parsed.data : null,
                },
              ];
            });
            const firstCall = calls[0];
            const usage = modelUsage(event.response);

            if (!firstCall) return { kind: "completed", text: finalText, ...usage };

            if (baseURL === OPENAI_RESOURCE && event.response.prompt_cache_options) {
              comparisonResponseId = event.response.id;
            } else {
              comparisonResponseId = undefined;
            }

            outputByCall.set(firstCall.id, output);

            return { kind: "tool_calls", text: finalText, calls, ...usage };
          }

          if (
            event.type === "response.incomplete" &&
            event.response.incomplete_details?.reason === "max_output_tokens"
          ) {
            return { kind: "output_limit", text, ...modelUsage(event.response) };
          }

          if (
            event.type === "response.failed" ||
            event.type === "response.incomplete" ||
            event.type === "error"
          ) {
            return streamFailure(event, requestId);
          }
        }
      } catch (error) {
        signal.throwIfAborted();

        if (error instanceof APIError) return modelRequestFailure(error);

        throw error;
      }

      signal.throwIfAborted();

      return { kind: "failed", message: "The model stream ended before completion." };
    },
  };
}
