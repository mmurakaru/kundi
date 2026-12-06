import type { ToolDefinition } from "@kundi/tools";
import { z } from "zod";
import { openAIAccessToken, signInWithOpenAI } from "./openai-sign-in.ts";
import { OPENAI_RESOURCE } from "./openai-oauth.ts";
import { responsesModel } from "./responses-model.ts";

const XAI_RESOURCE = "https://api.x.ai/v1";

function xaiApiKey(): string {
  const key = process.env["XAI_API_KEY"]?.trim();

  if (!key) throw new Error("Set XAI_API_KEY to a Grok API key.");

  return key;
}

async function checkXaiApiKey(signal: AbortSignal): Promise<void> {
  const response = await fetch(`${XAI_RESOURCE}/models`, {
    headers: { Authorization: `Bearer ${xaiApiKey()}` },
    redirect: "error",
    signal,
  });

  await response.body?.cancel();

  if (!response.ok) throw new Error(`xAI could not verify the API key (HTTP ${response.status}).`);
}

async function firstOpenAIModel(accessToken: string, signal: AbortSignal): Promise<string> {
  const response = await fetch(`${OPENAI_RESOURCE}/models`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal,
    redirect: "error",
  });

  if (!response.ok) throw new Error(`OpenAI model list request failed (HTTP ${response.status}).`);

  const catalog = z
    .object({
      models: z.array(z.object({ slug: z.string().min(1), visibility: z.string() })),
    })
    .safeParse(await response.json());
  const model = catalog.success
    ? catalog.data.models.find((entry) => entry.visibility === "list")
    : undefined;

  if (!model) throw new Error("No OpenAI model is available. Specify a model with --model.");

  return model.slug;
}

export const providerName = z.enum(["openai", "xai"]);

export const providers = {
  openai: {
    login: signInWithOpenAI,
    async model(
      model: string | undefined,
      signal: AbortSignal,
      toolDefinitions: readonly ToolDefinition[] = [],
    ) {
      const token = await openAIAccessToken(signal);

      return responsesModel(
        OPENAI_RESOURCE,
        token,
        model ?? (await firstOpenAIModel(token, signal)),
        toolDefinitions,
      );
    },
  },
  xai: {
    login: checkXaiApiKey,
    async model(
      model: string | undefined,
      signal: AbortSignal,
      toolDefinitions: readonly ToolDefinition[] = [],
    ) {
      signal.throwIfAborted();

      return responsesModel(XAI_RESOURCE, xaiApiKey(), model ?? "grok-4.7", toolDefinitions);
    },
  },
};
