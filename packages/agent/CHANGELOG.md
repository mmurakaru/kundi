# @kundi/agent

## 0.1.0-beta.2

### Minor Changes

- 1007061: Import `runAgentLoop`, `runTracedAgentLoop` and their TypeScript types from `@90percent/kundi/agent`.
  The traced loop waits for synchronous or asynchronous trace publication before returning.
- 3e6b4c2: Session and trace schemas use version 2 with `sessionId` and `traceId`.
  Tool calls use `id` and tool results use `callId`.
  The root span holds the start and end times of each run.
  Each model and tool span has a `spanId` and a `parentSpanId` that links it to the root.
  Start a new session to use this version.

## 0.1.0-beta.1

### Patch Changes

- Report completed, cancelled, and failed agent runs and record their results in traces.

## 0.1.0-beta.0

### Minor Changes

- 56e6d64: Initial beta with OpenAI and Grok sign-in, workspace tools, and local session tracing.
