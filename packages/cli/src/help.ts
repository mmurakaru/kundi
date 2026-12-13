export const RESUME_USAGE = 'kundi resume (--last | <session-id>) "prompt"';
export const MODELS_USAGE = "kundi models [--provider <openai|xai>]";
export const SET_PROVIDER_USAGE = "kundi config set provider <openai|xai>";
export const HELP_TEXT = `A lean coding agent.

Usage:
  kundi [--provider <openai|xai>] [--model <model>] "prompt"
  ${RESUME_USAGE}
  kundi login [openai|xai]
  kundi config [command] [options]
  ${MODELS_USAGE}
  kundi version
  kundi --mock [--json] "read <path>"
  kundi --mock [--json] "search <text>"
  kundi --mock [--json] "glob <pattern>"

Common commands:
  resume   Continue a saved conversation
  login    Sign in to a provider and make it the default
  config   Manage configuration
  models   List available models
  version  Print version information

Options:
  -h, --help                help for kundi
      --provider PROVIDER   use PROVIDER for this prompt (openai or xai)
      --model MODEL         use MODEL for this prompt
      --mock                run an offline prompt and print its transcript
      --json                print the mock transcript as JSON
`;

export const CONFIG_HELP_TEXT = `Manage configuration

Usage:
  kundi config [command] [options]

Commands:
  set  Set a configuration value

Options:
  -h, --help  help for config
`;
export const CONFIG_SET_HELP_TEXT = `Set the default provider

Usage:
  ${SET_PROVIDER_USAGE}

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
