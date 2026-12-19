# TUI startup

The production target is a median below 30 ms from process launch to the first visible cursor.

## Run

[Install Zig](https://ziglang.org/learn/getting-started/#installing-zig) and run any command in the table from the repository root on macOS or Linux.
For the two commands that use `$bundle`, build and unpack the CLI first in the same shell.

```sh
output=$(mktemp -d)
pnpm kundi:pack "$output"
tar -xzf "$output"/*.tgz -C "$output"
bundle="$output/package/kundi.mjs"
```

`--cli` runs the entry file with Node.
`--executable` starts the specified program directly, so the packed CLI uses its shebang.
With no arguments, the benchmark runs the isolated TUI with Node.

## Results

Each command ran 20 times after one warmup on macOS arm64 with Zig 0.16.0, Node 24.18.1 and pnpm 12.26.0.
Both timers start when the benchmark launches the child process.

| Benchmark command                              | Cursor median | Cursor p95 | First character median |
| ---------------------------------------------- | ------------: | ---------: | ---------------------: |
| `pnpm bench:tui --executable pnpm kundi:dev`   |      127.2 ms |   140.4 ms |               127.8 ms |
| `pnpm bench:tui --executable pnpm kundi`       |      101.6 ms |   114.6 ms |               102.2 ms |
| `pnpm bench:tui --cli packages/cli/src/cli.ts` |       60.9 ms |    62.3 ms |                61.5 ms |
| `pnpm bench:tui --cli "$bundle"`               |       29.4 ms |    34.0 ms |                30.0 ms |
| `pnpm bench:tui --executable "$bundle"`        |       30.0 ms |    37.6 ms |                30.5 ms |
| `pnpm bench:tui`                               |       58.5 ms |    64.0 ms |                59.0 ms |

> [!NOTE]
> The benchmark waits for the footer and cursor, types one character, then exits with Ctrl+C.
> Timings exclude compilation, the first model request and session recovery.

## Historical baseline

These measurements predate the startup optimizations.
The commands below measure the same launch paths on the current checkout.

| Benchmark command                              | Cursor median | Cursor p95 |
| ---------------------------------------------- | ------------: | ---------: |
| `pnpm bench:tui --executable pnpm kundi:dev`   |        312 ms |     336 ms |
| `pnpm bench:tui --executable pnpm kundi`       |        213 ms |     228 ms |
| `pnpm bench:tui --cli packages/cli/src/cli.ts` |        171 ms |     181 ms |
| `pnpm bench:tui --cli "$bundle"`               |        128 ms |     138 ms |
| `pnpm bench:tui`                               |         73 ms |      75 ms |
