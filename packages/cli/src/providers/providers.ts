import type { ToolDefinition } from "@kundi/tools";
import { z } from "zod";
import { openAIAccessToken, signInWithOpenAI } from "./openai-sign-in.ts";
import { OPENAI_RESOURCE } from "./openai-oauth.ts";
import { responsesModel } from "./responses-model.ts";
import { signInWithXai, xaiAccessToken } from "./xai-sign-in.ts";

export const XAI_RESOURCE = "https://api.x.ai/v1";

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
    login: signInWithXai,
    async model(
      model: string | undefined,
      signal: AbortSignal,
      toolDefinitions: readonly ToolDefinition[] = [],
    ) {
      const token = (await xaiAccessToken(signal)) ?? process.env["XAI_API_KEY"]?.trim();

      if (!token) throw new Error("Run kundi login xai to connect Grok, or set XAI_API_KEY.");

      return responsesModel(XAI_RESOURCE, token, model ?? "grok-4.7", toolDefinitions);
    },
  },
};
