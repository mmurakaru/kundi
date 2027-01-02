# @kundi/cli

## 0.1.0-beta.15

### Patch Changes

- dbabf45: Update the OpenAI SDK to 7.82.1.
- d6a56b2: Update the OpenAI SDK to 7.79.0.
- 5c049e1: Update the OpenAI SDK to 7.80.0.

## 0.1.0-beta.14

### Minor Changes

- 187cdc5: Add web search with Exa and Parallel. Both services work without an API key.

### Patch Changes

- 7abfba4: Update the OpenAI SDK to 7.76.0.
- 5bac0e0: Update the OpenAI SDK to 7.77.0.
- 657dae3: Update the OpenAI SDK to 7.74.1.
- Updated dependencies [187cdc5]
  - @kundi/tools@0.1.0-beta.4

## 0.1.0-beta.13

### Patch Changes

- b8f04e3: Include the Apache-2.0 license in the npm package and declare it in the package metadata.

## 0.1.0-beta.12

### Patch Changes

- 923fa1a: Keep the prompt background uniform across text and rounded edges.
- 9ee0c14: Draw prompt bubbles with squircle corners in terminals that support Kitty graphics.
- Updated dependencies [923fa1a]
- Updated dependencies [9ee0c14]
  - @kundi/tui@0.1.0-beta.4

## 0.1.0-beta.11

### Minor Changes

- c452129: Use `createAgent` from `@90percent/kundi/agent` to prompt a coding agent, stream text and resume saved sessions from TypeScript.

## 0.1.0-beta.10

### Minor Changes

- 6c9dc45: Use `kundi config set prompt-alignment left` to align submitted prompts on the left.
  The default is `right`.
- 6c9dc45: Show submitted prompts in rounded bubbles with a Unicode outline on terminals without Kitty graphics.

### Patch Changes

- 6c9dc45: Use `gpt-6.3-astra` with medium reasoning effort by default for OpenAI.
- Updated dependencies [6c9dc45]
  - @kundi/tui@0.1.0-beta.3

## 0.1.0-beta.9

### Minor Changes

- 63572cd: In a terminal, `kundi "prompt"` submits the prompt and keeps the session open for follow-up questions.
  Use `kundi prompt "prompt"` to print the answer and exit.

### Patch Changes

- Updated dependencies [63572cd]
  - @kundi/tui@0.1.0-beta.2

## 0.1.0-beta.8

### Minor Changes

- 572d066: Start an interactive terminal session when running `kundi` without a prompt.

### Patch Changes

- fe575c7: Update `jose` to 6.3.1 for OpenAI token verification.
- Updated dependencies [572d066]
  - @kundi/tui@0.1.0-beta.1

## 0.1.0-beta.7

### Minor Changes

- 1007061: Import `runAgentLoop`, `runTracedAgentLoop` and their TypeScript types from `@90percent/kundi/agent`.
  The traced loop waits for synchronous or asynchronous trace publication before returning.
- 3e6b4c2: Session and trace schemas use version 2 with `sessionId` and `traceId`.
  Tool calls use `id` and tool results use `callId`.
  The root span holds the start and end times of each run.
  Each model and tool span has a `spanId` and a `parentSpanId` that links it to the root.
  Start a new session to use this version.

### Patch Changes

- Updated dependencies [1007061]
- Updated dependencies [3e6b4c2]
  - @kundi/agent@0.1.0-beta.2
  - @kundi/tools@0.1.0-beta.3

## 0.1.0-beta.6

### Minor Changes

- b9b0d11: Use `kundi mock glob "<pattern>"` to find matching file paths offline.
- c41156d: Use `--json` with `kundi mock` to print the transcript and run result as a single JSON object.
- b9b0d11: Pass the mock scenario and input separately, for example `kundi mock read "README.md"`.
  Use `kundi mock search "<text>" --glob "<pattern>"` to search matching files and read the first match.
  Use `--path` to limit the search to one file or directory.
  The grep tool accepts a list of workspace files in `paths`.

### Patch Changes

- Updated dependencies [b9b0d11]
  - @kundi/tools@0.1.0-beta.2

## 0.1.0-beta.5

### Minor Changes

- b119de2: Resume a saved conversation with `kundi resume <session-id> "prompt"` or use `kundi resume --last "prompt"` for the most recent session in the current directory.

### Patch Changes

- 6a4c3e7: Record input, cached input, and output token counts in model trace spans when the provider reports them.
- 55ff910: Record cache writes and OpenAI prompt cache comparisons in model trace spans.
  Include the provider error code, type, and request ID on failed model calls when available.

## 0.1.0-beta.4

### Patch Changes

- c9e9e32: Add `kundi version` to display the installed Kundi version.
- 2248c01: Add `kundi models` to list available models and mark the default for the selected provider.

## 0.1.0-beta.3

### Minor Changes

- 6796c40: Add `--mock` to read a workspace file or search for text and read the first match offline.
  The command prints the agent transcript.

### Patch Changes

- 1db56c6: Support Node.js 24.13.1 and later in the 24.x line and Node.js 26.13.1 and later in the 26.x line.

## 0.1.0-beta.2

### Patch Changes

- Require Node.js 26 or newer to run Kundi.

## 0.1.0-beta.1

### Patch Changes

- Save a default provider, select a provider or model per prompt, and show help for nested commands.
  Store local traces with a schema version.
- Updated dependencies
- Updated dependencies
  - @kundi/agent@0.1.0-beta.1
  - @kundi/tools@0.1.0-beta.1

## 0.1.0-beta.0

### Minor Changes

- 56e6d64: Initial beta with OpenAI and Grok sign-in, workspace tools, and local session tracing.

### Patch Changes

- Updated dependencies [56e6d64]
  - @kundi/agent@0.1.0-beta.0
  - @kundi/tools@0.1.0-beta.0
