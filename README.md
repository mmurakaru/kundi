kundi - a lean coding agent.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset=".github/assets/banner-light.svg">
  <img src=".github/assets/banner-light.svg" alt="A rounded prompt on the right says “hello world!” and Kundi replies “Hello, world! 👋” on the left." width="100%">
</picture>

## Install

See [package.json](package.json) for the supported Node.js versions.

```bash
npm install -g @90percent/kundi@beta
```

## Use

Sign in to a provider.

```bash
kundi login openai
# or
kundi login xai
```

Start an interactive session with or without a prompt.

```bash
kundi
# or
kundi "List all available agent tools"
```

Print the answer and exit.

```bash
kundi prompt "List all available agent tools"
```

Set the default provider.

```bash
kundi config set provider xai
```

Align submitted prompts on the left.
Use `right` to restore the default.

```bash
kundi config set prompt-alignment left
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
