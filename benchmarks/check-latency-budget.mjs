import { readFileSync } from "node:fs";

const MEAN_LATENCY_BUDGET_MICROSECONDS = new Map([
  ["single-model-call", 5],
  ["traced-tool-round-trip", 15],
  ["traced-tool-round-trip-with-history", 40],
]);

const reportPath = process.argv[2];

if (!reportPath) throw new Error("Provide the path to the Vitest benchmark report.");

const report = JSON.parse(readFileSync(reportPath, "utf8"));
const results = report.testResults.flatMap((suite) => suite.assertionResults);
const summary = [
  "### Agent loop benchmark SLO",
  "",
  "| Workload | Mean | Budget | Result |",
  "| --- | ---: | ---: | --- |",
];
let failed = false;

for (const [workload, budget] of MEAN_LATENCY_BUDGET_MICROSECONDS) {
  const result = results.find((entry) => entry.fullName === workload);
  const sample = result?.benchmarks
    ?.flatMap((benchmark) => benchmark.tasks)
    .find((task) => task.name === "current");
  const mean = sample?.latency?.mean * 1000;
  const measured = Number.isFinite(mean) && mean > 0;
  const passed = measured && mean <= budget;
  const display = measured ? `${mean.toFixed(2)} µs` : "Missing";

  summary.push(`| ${workload} | ${display} | ${budget} µs | ${passed ? "Pass" : "Fail"} |`);
  failed ||= !passed;
}

process.stdout.write(`${summary.join("\n")}\n`);

if (failed) process.exitCode = 1;
