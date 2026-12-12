# Contributing

## Run from source

Install the workspace dependencies with a [supported Node.js version](package.json).

```bash
pnpm install
```

Run a prompt offline without signing in and format the output with [jq](https://jqlang.org/download/).

```bash
pnpm kundi --mock "read README.md" --json | jq
```

Sign in to a provider.

```bash
pnpm kundi login openai
# or
pnpm kundi login xai
```

Run a prompt.

```bash
pnpm kundi "List all available agent tools"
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

## npm release

- Run `pnpm pack:cli` to build the npm tarball locally.
- Merge the release PR to pack, test, and publish the new version. [npm release workflow](.github/workflows/release.yml)
