export const SET_PROVIDER_USAGE = "kundi config set provider <openai|xai>";
export const HELP_TEXT = `A lean coding agent.

Usage:
  kundi [--provider <openai|xai>] [--model <model>] "prompt"
  kundi login [openai|xai]
  kundi config [command] [options]
  kundi --mock-model "read <path>"
  kundi --mock-model "search <text>"

Common commands:
  login   Sign in to a provider and make it the default
  config  Manage configuration

Options:
  -h, --help                help for kundi
      --model MODEL         use MODEL for this prompt
      --mock-model          run an offline read or search and print its transcript
      --provider PROVIDER   use PROVIDER for this prompt (openai or xai)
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
