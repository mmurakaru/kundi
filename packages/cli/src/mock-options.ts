export const mockOptions = {
  glob: {
    type: "string",
    input: "pattern",
    description: "search only files matching PATTERN (excludes --path)",
    valueDescription: "a file pattern",
  },
  path: {
    type: "string",
    input: "path",
    description: "search the file or directory at PATH (excludes --glob)",
    valueDescription: "a file or directory path",
  },
} as const;
