# Contributing

## Run from source

Install the workspace dependencies with a [supported Node.js version](package.json).

```bash
pnpm install
```

Run a scenario with a mock model and format the output with [jq](https://jqlang.org/download/).

```bash
pnpm kundi mock read "README.md" --json | jq
```

Sign in to a provider.

```bash
pnpm kundi login openai
# or
pnpm kundi login xai
```

Start an interactive session.

```bash
pnpm kundi:dev
```

Start an interactive session with or without a prompt.

```bash
pnpm kundi
# or
pnpm kundi "List all available agent tools"
```

Print the answer and exit.

```bash
pnpm kundi prompt "List all available agent tools"
```

Set the default provider.

```bash
pnpm kundi config set provider xai
```

## Checks

Run `pnpm check` before opening a pull request.

Add a changeset with `pnpm exec changeset` for a package version bump.
Run `pnpm exec changeset --empty` if the pull request needs no version bump.

Run `pnpm bench` to measure the agent loop.
See [Benchmarks](benchmarks/README.md) for baseline comparisons and pull request latency budgets.

[Install Zig](https://ziglang.org/learn/getting-started/#installing-zig) to run the [TUI startup benchmark](packages/tui/BENCHMARK.md) with `pnpm bench:tui`.

## npm release

- Run `pnpm kundi:pack` to build the npm tarball with the CLI and agent library.
- Merge the release PR to pack, test, and publish the new version. [npm release workflow](.github/workflows/release.yml)
