import { join } from "node:path";
import { expect, test } from "vitest";
import { runTracedAgentLoop } from "./agent-loop-tracing.ts";
import type { TracedAgentLoopOptions } from "./agent-loop-tracing.types.ts";
import { type AgentLoopOptions, runAgentLoop } from "./agent-loop.ts";
import type { AgentMessage } from "./agent-loop.types.ts";

const MAXIMUM_MEAN_LATENCY_INCREASE = 0.2;
const HISTORY_EXCHANGE_COUNT = 500;
const benchmarkMode = process.env["KUNDI_BENCHMARK_MODE"] ?? "report";

if (benchmarkMode !== "report" && benchmarkMode !== "save" && benchmarkMode !== "compare") {
  throw new Error("KUNDI_BENCHMARK_MODE must be report, save, or compare.");
}

const singleModelCallOptions = {
  prompt: "Summarize the project.",
  maximumModelCalls: 1,
  signal: new AbortController().signal,
  sessionLog: {
    sessionIdentifier: "benchmark-session",
    async readMessages() {
      return [];
    },
    async append() {},
  },
  model: {
    async streamResponse({ onText }) {
      onText("The project is a coding agent.");

      return { kind: "completed", text: "The project is a coding agent." };
    },
  },
  tools: {
    async run() {
      return { content: "Kundi is a coding agent." };
    },
  },
  onText() {},
} satisfies AgentLoopOptions;

const tracedToolRoundTripOptions = {
  ...singleModelCallOptions,
  maximumModelCalls: 2,
  model: {
    async streamResponse(request) {
      if (request.messages.at(-1)?.role === "tool") {
        return singleModelCallOptions.model.streamResponse(request);
      }

      return {
        kind: "tool_calls",
        text: "",
        calls: [{ identifier: "read-project", name: "read", arguments: { path: "README.md" } }],
      };
    },
  },
  publishTrace() {},
} satisfies TracedAgentLoopOptions;

const priorExchange = [
  { role: "user", text: "What does this project do?" },
  { role: "assistant", text: "It runs a coding agent in the terminal.", toolCalls: [] },
] satisfies AgentMessage[];
const longHistory = Array.from({ length: HISTORY_EXCHANGE_COUNT }, () => priorExchange).flat();
const longHistoryOptions = {
  ...tracedToolRoundTripOptions,
  sessionLog: {
    ...tracedToolRoundTripOptions.sessionLog,
    async readMessages() {
      return longHistory;
    },
  },
} satisfies TracedAgentLoopOptions;

const scenarios = [
  { name: "single-model-call", run: () => runAgentLoop(singleModelCallOptions) },
  { name: "traced-tool-round-trip", run: () => runTracedAgentLoop(tracedToolRoundTripOptions) },
  {
    name: "traced-tool-round-trip-with-history",
    run: () => runTracedAgentLoop(longHistoryOptions),
  },
];

for (const { name, run } of scenarios) {
  test(name, async ({ bench }) => {
    const baselinePath = join("benchmarks", ".results", `${name}.json`);
    const current = bench(
      "current",
      benchmarkMode === "save" ? { writeResult: baselinePath } : {},
      async () => {
        const result = await run();

        if (result.kind !== "completed") throw new Error(`Benchmark ${name} did not complete.`);
      },
    );

    if (benchmarkMode === "compare") {
      const results = await bench.compare(current, bench.from("baseline", baselinePath));

      expect(results.get("current")).not.toBeSlowerThan(results.get("baseline"), {
        delta: MAXIMUM_MEAN_LATENCY_INCREASE,
      });

      return;
    }

    await current.run();
  });
}
