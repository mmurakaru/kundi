export const providerDefaults = {
  openai: { defaultModel: "gpt-6.3-astra", effort: "medium" },
  xai: { defaultModel: "grok-4.7", effort: "high" },
} as const;

export type ProviderName = keyof typeof providerDefaults;

export function isProviderName(value: string | undefined): value is ProviderName {
  return value !== undefined && Object.hasOwn(providerDefaults, value);
}

export function parseProviderName(value: string) {
  if (!isProviderName(value)) throw new Error("Expected provider openai or xai.");

  return value;
}
