type CommandOptions = {
  readonly help?: boolean | undefined;
  readonly json?: boolean | undefined;
  readonly last?: boolean | undefined;
  readonly model?: string | undefined;
  readonly provider?: string | undefined;
};

export type CommandContext = {
  readonly commandArguments: readonly string[];
  readonly values: CommandOptions;
  readonly signal: AbortSignal;
  readonly interrupt: () => void;
  readonly interactive: boolean;
};
