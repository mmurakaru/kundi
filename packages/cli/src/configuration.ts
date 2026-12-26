import { join } from "node:path";
import type { SearchProvider } from "@kundi/tools";
import { kundiDirectory, readLocalFile } from "./local-files.ts";
import { isProviderName, type ProviderName } from "./providers/defaults.ts";

export type Configuration = {
  promptAlignment?: "left" | "right";
  provider?: ProviderName;
  search?: SearchProvider;
  models?: Partial<Record<ProviderName, string>>;
};

export const configurationFile = join(kundiDirectory("config"), "config.json");

export function isPromptAlignment(value: unknown): value is "left" | "right" {
  return value === "left" || value === "right";
}

export function isSearchProvider(value: unknown): value is SearchProvider {
  return value === "exa" || value === "parallel";
}

function isModel(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isConfiguration(value: unknown): value is Configuration {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;

  if (
    "provider" in value &&
    (typeof value.provider !== "string" || !isProviderName(value.provider))
  )
    return false;

  if ("search" in value && !isSearchProvider(value.search)) return false;

  if ("promptAlignment" in value && !isPromptAlignment(value.promptAlignment)) return false;

  if (!("models" in value)) return true;

  const { models } = value;

  return (
    models !== null &&
    typeof models === "object" &&
    !Array.isArray(models) &&
    (!("openai" in models) || isModel(models.openai)) &&
    (!("xai" in models) || isModel(models.xai))
  );
}

export async function readConfiguration(): Promise<Configuration> {
  const saved = await readLocalFile(configurationFile);

  if (saved === undefined) return {};

  const value: unknown = JSON.parse(saved);

  if (!isConfiguration(value)) throw new Error("Invalid Kundi configuration.");

  return value;
}
