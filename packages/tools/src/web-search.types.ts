export type SearchProvider = "exa" | "parallel";

export type SearchSource = {
  readonly title: string;
  readonly url: string;
  readonly snippet: string;
};

export type WebSearchOptions = {
  readonly provider?: SearchProvider | undefined;
  readonly onProgress?: ((message: string, callId: string) => void) | undefined;
};
