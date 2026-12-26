import type { MockScenario } from "./mock.types.ts";

export const PROMPT_USAGE = 'kundi prompt [--provider <openai|xai>] [--model <model>] "prompt"';
export const RESUME_USAGE = 'kundi resume (--last | <session-id>) "prompt"';
export const MODELS_USAGE = "kundi models [--provider <openai|xai>]";
export const CONFIG_SET_USAGE = `kundi config set provider <openai|xai>
  kundi config set search <exa|parallel>
  kundi config set prompt-alignment <left|right>`;
export const HELP_TEXT = `A lean coding agent.

Usage:
  kundi [--provider <openai|xai>] [--model <model>] ["prompt"]
  ${PROMPT_USAGE}
  ${RESUME_USAGE}
  kundi login [openai|xai]
  kundi config [command] [options]
  ${MODELS_USAGE}
  kundi version
  kundi mock [command] [options]

Common commands:
  prompt   Print the answer and exit
  resume   Continue a saved conversation
  login    Sign in to a provider and make it the default
  config   Manage configuration
  models   List available models
  version  Print version information
  mock     Run a scenario with a mock model

Options:
  -h, --help                help for kundi
      --provider PROVIDER   use PROVIDER for this prompt (openai or xai)
      --model MODEL         use MODEL for this prompt
`;

export function mockHelp(scenarios: ReadonlyMap<string, { description: string }>) {
  return `Run a scenario with a mock model

Usage:
  kundi mock [command] [options]

Commands:
${Array.from(scenarios, ([name, command]) => `  ${name.padEnd(9)}${command.description}`).join("\n")}

Options:
  -h, --help  help for mock
`;
}

export function mockCommandUsage(name: string, command: MockScenario) {
  const flags = Object.entries(command.options ?? {}).map(
    ([flag, option]) => `[--${flag} "<${option.input}>"]`,
  );

  return [`kundi mock ${name} "<${command.input}>"`, ...flags, "[--json]"].join(" ");
}

export function mockCommandHelp(name: string, command: MockScenario) {
  const options = Object.entries(command.options ?? {}).map(([flag, option]) => {
    const label = `--${flag} ${option.input.toUpperCase()}`;

    return `      ${label.padEnd(16)}${option.description}`;
  });

  return `${command.description}

Usage:
  ${mockCommandUsage(name, command)}

Options:
${[...options, "      --json          print the transcript as JSON", `  -h, --help          help for ${name}`].join("\n")}
`;
}

export const CONFIG_HELP_TEXT = `Manage configuration

Usage:
  kundi config [command] [options]

Commands:
  set  Set a configuration value

Options:
  -h, --help  help for config
`;
export const CONFIG_SET_HELP_TEXT = `Set a configuration value

Usage:
  ${CONFIG_SET_USAGE}

Options:
  -h, --help  help for set
`;

export const MODELS_HELP_TEXT = `List available models

Usage:
  ${MODELS_USAGE}

Options:
  -h, --help                help for models
      --provider PROVIDER   list models for PROVIDER (openai or xai)
`;

export const VERSION_HELP_TEXT = `Print version information

Usage:
  kundi version

Options:
  -h, --help  help for version
`;

export const RESUME_HELP_TEXT = `Continue a saved conversation in its original directory with the same provider.

Usage:
  ${RESUME_USAGE}

Options:
  -h, --help                help for resume
      --last                resume the most recent session in this directory
      --model MODEL         use MODEL for this prompt
      --provider PROVIDER   require the saved provider to match PROVIDER
`;
