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

const openAIModelCatalog = z
  .object({
    models: z.array(z.object({ slug: z.string().min(1), visibility: z.string() })),
  })
  .transform(({ models }) =>
    models.filter((entry) => entry.visibility === "list").map((entry) => entry.slug),
  );

const xaiModelCatalog = z
  .object({
    models: z.array(z.object({ id: z.string().min(1) })),
  })
  .transform(({ models }) => models.map((entry) => entry.id));

async function grokToken(signal: AbortSignal): Promise<string> {
  const token = (await xaiAccessToken(signal)) ?? process.env["XAI_API_KEY"]?.trim();

  if (!token) throw new Error("Run kundi login xai to connect Grok, or set XAI_API_KEY.");

  return token;
}

async function fetchModelCatalog(
  provider: "OpenAI" | "xAI",
  url: string,
  schema: z.ZodType<string[]>,
  accessToken: string,
  signal: AbortSignal,
): Promise<string[]> {
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal,
    redirect: "error",
  });

  if (!response.ok)
    throw new Error(`${provider} model list request failed (HTTP ${response.status}).`);

  const catalog = schema.safeParse(await response.json());

  if (!catalog.success) throw new Error(`Invalid ${provider} model catalog.`);

  return catalog.data;
}

function openAIModels(accessToken: string, signal: AbortSignal): Promise<string[]> {
  return fetchModelCatalog(
    "OpenAI",
    `${OPENAI_RESOURCE}/models`,
    openAIModelCatalog,
    accessToken,
    signal,
  );
}

async function defaultOpenAIModel(accessToken: string, signal: AbortSignal): Promise<string> {
  const models = await openAIModels(accessToken, signal);

  if (!models.includes(DEFAULT_OPENAI_MODEL)) {
    throw new Error(
      `OpenAI default model ${DEFAULT_OPENAI_MODEL} is unavailable. Specify a model with --model.`,
    );
  }

  return DEFAULT_OPENAI_MODEL;
}

export const providers = {
  openai: {
    login: signInWithOpenAI,
    defaultModel: DEFAULT_OPENAI_MODEL,
    async listModels(signal: AbortSignal) {
      return openAIModels(await openAIAccessToken(signal), signal);
    },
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
    defaultModel: DEFAULT_GROK_MODEL,
    async listModels(signal: AbortSignal) {
      const token = await grokToken(signal);

      return fetchModelCatalog(
        "xAI",
        `${XAI_RESOURCE}/language-models`,
        xaiModelCatalog,
        token,
        signal,
      );
    },
    async model(
      model: string | undefined,
      signal: AbortSignal,
      toolDefinitions: readonly ToolDefinition[] = [],
    ) {
      const token = await grokToken(signal);

      return responsesModel(XAI_RESOURCE, token, model ?? DEFAULT_GROK_MODEL, toolDefinitions);
    },
  },
};
