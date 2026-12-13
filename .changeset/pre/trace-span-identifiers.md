---
"@kundi/agent": minor
"@kundi/cli": minor
---

Session and trace schemas use version 2 with `sessionId` and `traceId`.
Tool calls use `id` and tool results use `callId`.
The root span holds the start and end times of each run.
Each model and tool span has a `spanId` and a `parentSpanId` that links it to the root.
Start a new session to use this version.
