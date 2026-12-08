import type { ToolDefinition } from "@kundi/tools";
import { z } from "zod";
import { OPENAI_RESOURCE } from "./openai-oauth.ts";
import { openAIAccessToken, signInWithOpenAI } from "./openai-sign-in.ts";
import { responsesModel } from "./responses-model.ts";
import { signInWithXai, xaiAccessToken } from "./xai-sign-in.ts";

export const XAI_RESOURCE = "https://api.x.ai/v1";
export const providerName = z.enum(["openai", "xai"]);

const DEFAULT_OPENAI_MODEL = "gpt-6.2-sol";
const DEFAULT_GROK_MODEL = "grok-4.7";

const openAIModelCatalog = z.object({
  models: z.array(z.object({ slug: z.string().min(1), visibility: z.string() })),
});

async function defaultOpenAIModel(accessToken: string, signal: AbortSignal): Promise<string> {
  const response = await fetch(`${OPENAI_RESOURCE}/models`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal,
    redirect: "error",
  });

  if (!response.ok) throw new Error(`OpenAI model list request failed (HTTP ${response.status}).`);

  const catalog = openAIModelCatalog.safeParse(await response.json());
  const isAvailable =
    catalog.success &&
    catalog.data.models.some(
      (entry) => entry.slug === DEFAULT_OPENAI_MODEL && entry.visibility === "list",
    );

  if (!isAvailable) {
    throw new Error(
      `OpenAI default model ${DEFAULT_OPENAI_MODEL} is unavailable. Specify a model with --model.`,
    );
  }

  return DEFAULT_OPENAI_MODEL;
}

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
        model ?? (await defaultOpenAIModel(token, signal)),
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

      return responsesModel(XAI_RESOURCE, token, model ?? DEFAULT_GROK_MODEL, toolDefinitions);
    },
  },
};
