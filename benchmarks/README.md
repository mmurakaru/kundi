# Benchmarks

## Kundi

Run `pnpm bench` from the repository root to see timings for each workload.

- One model call with a streamed text response.
- A traced run that calls a tool and sends its result back to the model.
- The same traced run with 1,000 prior messages.

The model, tool, and session log use deterministic in-memory fixtures.
The suite measures loop overhead, including tracing and copying conversation history.

Save a baseline before changing the code, then compare against it on the same machine and Node version.

```bash
KUNDI_BENCHMARK_MODE=save pnpm bench
# Run after changing the code.
KUNDI_BENCHMARK_MODE=compare pnpm bench
```

Vitest writes the baseline to `benchmarks/.results/` in this checkout.
Comparison fails if mean latency is more than 20% above the saved baseline in any workload.
Repeat close comparisons to see whether the difference is reproducible.
Use the results for the measured workloads, and add a focused case when a change touches a performance-sensitive path outside this suite. [Vitest benchmarking guide](https://vitest.dev/guide/benchmarking.html#stability)

### Pull request latency budget

The Benchmarks job publishes mean latency in its summary.
For pull requests from a branch in this repository, CI posts the same table in one comment and updates it on each run.
The required GitHub check fails if a workload has no result or exceeds its budget.

| Workload                                         | Maximum mean latency |
| ------------------------------------------------ | -------------------: |
| One model call                                   |                 5 µs |
| Traced tool round trip                           |                15 µs |
| Traced tool round trip with 1,000 prior messages |                40 µs |

These initial budgets allow headroom above the local baseline for differences between machines.

## How other projects measure performance

**Earendil Works Pi** benchmarks specific workloads.
Durable's storage suite seeds fixtures, warms up the runtime, and measures reads, writes, and reopen operations across memory, SQLite, Store, and JSONL backends. [Storage suite](https://github.com/earendil-works/pi/blob/902cd683f234766a8c5e47266b5036de06d4898b/packages/durable/test/storage.bench.ts)
Run it from the Pi checkout with `npm run bench:storage --workspace packages/durable -- --run`. [Pi benchmark scripts](https://github.com/earendil-works/pi/blob/902cd683f234766a8c5e47266b5036de06d4898b/packages/durable/package.json#L152-L166)
Chord compares the same benchmark across revisions and has a standalone workload check that exits with an error when a timing budget is missed. [Chord measurements](https://github.com/earendil-works/pi/blob/902cd683f234766a8c5e47266b5036de06d4898b/packages/chord/docs/benchmarks.md#L1094-L1125) · [Budget check](https://github.com/earendil-works/pi/blob/902cd683f234766a8c5e47266b5036de06d4898b/packages/chord/test/bench/slice-14.ts#L726-L730)
Pi runs its regular checks and tests in standard CI and runs these timing suites separately. [Pi CI](https://github.com/earendil-works/pi/blob/902cd683f234766a8c5e47266b5036de06d4898b/.github/workflows/ci.yml)

**Earendil Works Gondolin** checks backend behavior in CI and enforces a separate budget for the number of runtime dependencies in its native executable.
The dependency budget can be run with `make -C native deps` and measures dependency count. [Gondolin CI](https://github.com/earendil-works/gondolin/blob/b941ae92d3d538bd983bcd2699a5f7c4cbf433aa/.github/workflows/ci.yml#L99-L111) · [Dependency budget check](https://github.com/earendil-works/gondolin/blob/b941ae92d3d538bd983bcd2699a5f7c4cbf433aa/native/scripts/count-deps.sh#L45-L64)

**Immer** runs a separate suite for adding data, updating todos, incremental updates, and mutating large objects.
Run `yarn build` followed by `yarn test:perf` from the Immer checkout. [Immer benchmark scripts](https://github.com/immerjs/immer/blob/b80ac34777bbab332d0aa3ded8dc81dc246c1eb9/package.json#L25-L33)
CI runs the benchmark suite, and its timing helper prints a result from five measurements per case for review. [Immer CI](https://github.com/immerjs/immer/blob/b80ac34777bbab332d0aa3ded8dc81dc246c1eb9/.github/workflows/test.yml#L19-L28) · [Timing helper](https://github.com/immerjs/immer/blob/b80ac34777bbab332d0aa3ded8dc81dc246c1eb9/__performance_tests__/measure.mjs#L3-L20)
