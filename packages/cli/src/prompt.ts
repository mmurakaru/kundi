import { stdout } from "node:process";
import { fileURLToPath } from "node:url";
import { runTerminal, type TerminalTurn } from "@kundi/tui";
import type { CommandContext } from "./command.types.ts";
import { readConfiguration } from "./configuration.ts";
import { directoryLabel } from "./directory-label.ts";
import type { SessionSelection } from "./local-agent-session.ts";
import { parseProviderName, providerDefaults } from "./providers/defaults.ts";

const loadRuntime = () => import("./agent-runtime.ts");
const loadChildProcess = () => import("node:child_process");

async function playStartupSound() {
  if (process.platform !== "darwin" || process.env["KUNDI_SOUND"] === "0") return;

  const { spawn } = await loadChildProcess();
  const sound = fileURLToPath(new URL("../sounds/loading.caf", import.meta.url));
  const player = spawn("/usr/bin/afplay", ["--rate", "1.2", sound], { stdio: "ignore" });

  player.once("error", () => {});
  player.unref();
}

async function readTranscript(selection: SessionSelection, requestedProvider?: string) {
  const { loadTranscript } = await loadRuntime();

  return loadTranscript(selection, requestedProvider);
}

type PromptRequest =
  | { mode: "interactive"; prompt: string | undefined }
  | { mode: "once"; prompt: string };

export async function runProviderPrompt(
  { values, signal, interrupt }: CommandContext,
  request: PromptRequest,
  selection?: SessionSelection,
) {
  const saved = await readConfiguration();
  const requestedProvider =
    values.provider === undefined ? undefined : parseProviderName(values.provider);
  const previous =
    selection && request.mode === "interactive"
      ? await readTranscript(selection, requestedProvider)
      : undefined;

  const defaultProvider =
    previous?.header.provider ?? requestedProvider ?? saved.provider ?? "openai";
  const defaultModel = values.model ?? previous?.header.model ?? saved.models?.[defaultProvider];
  const origin = {
    provider: defaultProvider,
    model: defaultModel ?? providerDefaults[defaultProvider].defaultModel,
  };

  const selectedProvider = providerDefaults[origin.provider];
  const effort =
    origin.model === selectedProvider.defaultModel ? selectedProvider.effort : undefined;
  let current: SessionSelection | undefined = previous
    ? { kind: "resume", sessionId: previous.header.sessionId }
    : selection;

  async function submit(text: string, turn?: TerminalTurn) {
    const { runTurn } = await loadRuntime();

    await runTurn(text, turn, {
      selection: current,
      origin,
      requestedProvider,
      searchProvider: saved.search,
      selectModel: (savedModel) => (selection ? (values.model ?? savedModel) : defaultModel),
      effort,
      signal,
      interrupt,
      onSession(sessionId) {
        current = { kind: "resume", sessionId };
      },
    });
  }

  if (request.mode === "once") return submit(request.prompt);

  const directory = process.cwd();

  await runTerminal({
    directoryLabel: () => directoryLabel(directory),
    history: previous?.history ?? [],
    promptAlignment: saved.promptAlignment,
    initialPrompt: request.prompt,
    onReady() {
      void playStartupSound().catch(() => undefined);
    },
    onExit() {
      if (current?.kind === "resume") stdout.write(`kundi resume ${current.sessionId}\n`);
    },
    model: origin.model,
    effort,
    signal,
    submit,
  });
}
