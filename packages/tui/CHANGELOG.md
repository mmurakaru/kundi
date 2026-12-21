# @kundi/tui

## 0.1.0-beta.4

### Patch Changes

- 923fa1a: Keep the prompt background uniform across text and rounded edges.
- 9ee0c14: Draw prompt bubbles with squircle corners in terminals that support Kitty graphics.

## 0.1.0-beta.3

### Minor Changes

- 6c9dc45: Show submitted prompts in rounded bubbles with a Unicode outline on terminals without Kitty graphics.

## 0.1.0-beta.2

### Minor Changes

- 63572cd: In a terminal, `kundi "prompt"` submits the prompt and keeps the session open for follow-up questions.
  Use `kundi prompt "prompt"` to print the answer and exit.

## 0.1.0-beta.1

### Minor Changes

- 572d066: Start an interactive terminal session when running `kundi` without a prompt.
