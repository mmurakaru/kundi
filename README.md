kundi - a lean coding agent.

init

```bash
pnpm install
```

auth

```bash
pnpm kundi login openai
# or
pnpm kundi login xai
```

prompt

```bash
pnpm kundi "List all available agent tools"
```

Set the default provider.

```bash
pnpm kundi config set provider xai
```

> [!NOTE]
> Use `--model <model>` to select a specific model for a prompt.
>
> Show commands and options with `pnpm kundi --help`.

## Tools

| Action                          | Tool    |
| ------------------------------- | ------- |
| Read a file or list a directory | `read`  |
| Find paths                      | `glob`  |
| Search contents                 | `grep`  |
| Edit a file                     | `edit`  |
| Write a file                    | `write` |
| Run commands                    | `shell` |

`shell` asks for approval before each command and is available in an interactive terminal.
