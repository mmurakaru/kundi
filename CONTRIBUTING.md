# Contributing

Run `pnpm check` before opening a pull request.

Add a changeset with `pnpm exec changeset` for a package version bump.
Run `pnpm exec changeset --empty` if the pull request needs no version bump.

Run `pnpm bench` to measure the agent loop.
See [Benchmarks](benchmarks/README.md) for baseline comparisons and pull request latency budgets.

## npm release

- Run `pnpm pack:cli` to build the npm tarball locally.
- Pack, test, and publish from GitHub Actions. [npm release workflow](.github/workflows/release.yml)
