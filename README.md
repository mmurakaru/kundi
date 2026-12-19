kundi - a lean coding agent.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset=".github/assets/banner-light.svg">
  <img src=".github/assets/banner-light.svg" alt="Kundi ready for input with the working directory, Git branch, model and reasoning effort in the footer" width="100%">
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

Start an interactive session.

```bash
kundi
```

On macOS, set `KUNDI_SOUND=0` to mute the startup sound.

Run a prompt.

```bash
kundi "List all available agent tools"
```

Set the default provider.

```bash
kundi config set provider xai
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
