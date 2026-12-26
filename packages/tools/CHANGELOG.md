# @kundi/tools

## 0.1.0-beta.4

### Minor Changes

- 187cdc5: Add web search with Exa and Parallel. Both services work without an API key.

## 0.1.0-beta.3

### Patch Changes

- Updated dependencies [1007061]
- Updated dependencies [3e6b4c2]
  - @kundi/agent@0.1.0-beta.2

## 0.1.0-beta.2

### Minor Changes

- b9b0d11: Pass the mock scenario and input separately, for example `kundi mock read "README.md"`.
  Use `kundi mock search "<text>" --glob "<pattern>"` to search matching files and read the first match.
  Use `--path` to limit the search to one file or directory.
  The grep tool accepts a list of workspace files in `paths`.

## 0.1.0-beta.1

### Patch Changes

- Name workspace search and shell limits and the file modes used for workspace writes.
- Updated dependencies
  - @kundi/agent@0.1.0-beta.1

## 0.1.0-beta.0

### Minor Changes

- 56e6d64: Initial beta with OpenAI and Grok sign-in, workspace tools, and local session tracing.

### Patch Changes

- Updated dependencies [56e6d64]
  - @kundi/agent@0.1.0-beta.0
