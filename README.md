kundi - a lean coding agent.

init

```bash
pnpm install # requires Node.js 24 or 26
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

## Tools

| Action                          | Tool    |
| ------------------------------- | ------- |
| Read a file or list a directory | `read`  |
| Find paths                      | `glob`  |
| Search contents                 | `grep`  |
| Edit a file                     | `edit`  |
| Write a file                    | `write` |
| Run commands                    | `shell` |

> [!NOTE]
> `shell` asks for approval before each command and is available in an interactive terminal.
