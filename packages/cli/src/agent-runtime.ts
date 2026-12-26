import { stderr, stdin, stdout } from "node:process";
import { createInterface } from "node:readline/promises";
import { z } from "zod";
import type { AgentMessage, AgentToolCall } from "@kundi/agent";
import { runTracedAgentLoop } from "@kundi/agent/traced";
import type { TracedAgentLoopOptions } from "@kundi/agent/traced/types";
import {
  createToolRegistry,
  webSearchQuery,
  type SearchProvider,
  type ShellApproval,
} from "@kundi/tools";
import { escapeTerminalControls, type TerminalTurn, type TranscriptEntry } from "@kundi/tui";
import { throwIfAgentRunStopped } from "./agent-result.ts";
import {
  withLocalAgentSession,
  type LocalAgentSession,
  type SessionSelection,
} from "./local-agent-session.ts";
import { providers } from "./providers/providers.ts";
import type { ReasoningOptions } from "./providers/responses-model.ts";
import { checkProvider, type SessionOrigin } from "./session-history.ts";

export async function loadTranscript(selection: SessionSelection, requested: string | undefined) {
  return withLocalAgentSession(selection, async ({ header, log }) => {
    checkProvider(header.provider, requested);

    const history = (await log.readMessages()).flatMap(createTranscriptReader()).filter(Boolean);

    return { header, history };
  });
}

type TurnOptions = {
  selection: SessionSelection | undefined;
  origin: SessionOrigin;
  requestedProvider: string | undefined;
  searchProvider: SearchProvider | undefined;
  selectModel: (savedModel: string) => string | undefined;
  effort: ReasoningOptions["effort"];
  signal: AbortSignal;
  interrupt: () => void;
  onSession: (sessionId: string) => void;
};

export async function runTurn(text: string, turn: TerminalTurn | undefined, options: TurnOptions) {
  const { selection, origin, requestedProvider, selectModel, effort, interrupt } = options;
  const runSignal = turn?.signal ?? options.signal;

  runSignal.throwIfAborted();
  await withLocalAgentSession(selection ?? { kind: "new", origin }, async (session) => {
    const { provider } = session.header;

    checkProvider(provider, requestedProvider);

    const approval: ShellApproval | undefined = turn
      ? (request, approvalSignal) =>
          turn.confirm("Run shell command? " + JSON.stringify(request), approvalSignal)
      : stdin.isTTY && stderr.isTTY
        ? shellApproval(interrupt)
        : undefined;
    const tools = await createToolRegistry(process.cwd(), {
      approveShell: approval,
      webSearch: { provider: options.searchProvider, onProgress: turn?.onProgress },
    });
    const model = await providers[provider].model(
      selectModel(session.header.model),
      runSignal,
      tools.definitions,
      turn ? { effort, onEffort: turn.onEffort } : undefined,
    );

    try {
      await runPrompt(session, text, model, tools, runSignal, turn);
    } finally {
      if (turn && (await session.log.readMessages()).length)
        options.onSession(session.header.sessionId);
    }
  });
}

function shellApproval(interrupt: () => void): ShellApproval {
  return async ({ command, directory }, signal) => {
    const terminal = createInterface({ input: stdin, output: stderr });
    const closed = new AbortController();

    const closeApproval = () => closed.abort();

    const request = escapeTerminalControls(JSON.stringify({ directory, command }));

    terminal.once("close", closeApproval);
    terminal.on("SIGINT", interrupt);

    try {
      const answer = await terminal.question(`\nRun shell command? ${request} [y/N] `, {
        signal: AbortSignal.any([signal, closed.signal]),
      });

      return answer.trim().toLowerCase() === "y";
    } catch (error) {
      if (closed.signal.aborted && !signal.aborted) return false;

      throw error;
    } finally {
      terminal.removeListener("close", closeApproval);
      terminal.removeListener("SIGINT", interrupt);
      terminal.close();
    }
  };
}

const readInput = z.object({ path: z.string().min(1) });
const shellInput = z.object({ command: z.string() });
const shellOutput = z.object({ exitCode: z.number().nullable() });

function createTranscriptReader() {
  const commands = new Map<string, string>();

  function describeCall(call: AgentToolCall): TranscriptEntry[] {
    if (call.name === "read") {
      const input = readInput.safeParse(call.arguments);

      if (input.success) return [{ readPath: input.data.path }];
    }

    if (call.name === "web_search") {
      const query = webSearchQuery.safeParse(call.arguments);

      if (query.success) return [{ searchQuery: query.data, callId: call.id }];
    }

    if (call.name === "shell") {
      const input = shellInput.safeParse(call.arguments);

      if (input.success) {
        commands.set(call.id, input.data.command);

        return [];
      }
    }

    return [call.name];
  }

  return function transcriptEntries(message: AgentMessage): TranscriptEntry[] {
    if (message.role === "user") return [{ prompt: message.text }];

    if (message.role === "assistant")
      return [message.text, ...message.toolCalls.flatMap(describeCall)];

    const command = commands.get(message.callId);
    const { result } = message;

    if (command === undefined) return result.kind === "success" ? [] : [result.message];

    commands.delete(message.callId);
    const label = "shell " + JSON.stringify(command);

    if (result.kind !== "success") return [label + " - " + result.message];

    const output = shellOutput.safeParse(result.output);

    if (!output.success) return [label];

    const { exitCode } = output.data;

    return [label + (exitCode === null ? " - terminated" : " - exit " + exitCode)];
  };
}

function printAnswer(text: string) {
  if (text) stdout.write((stdout.isTTY ? escapeTerminalControls(text) : text) + "\n");
}

async function runPrompt(
  session: LocalAgentSession,
  prompt: string,
  model: TracedAgentLoopOptions["model"],
  tools: TracedAgentLoopOptions["tools"],
  signal: AbortSignal,
  turn?: TerminalTurn,
) {
  const transcriptEntries = createTranscriptReader();
  let partialAnswer = "";

  const loopResult = await runTracedAgentLoop({
    prompt,
    signal,
    model,
    tools,
    sessionLog: {
      ...session.log,
      async append(event) {
        await session.log.append(event);

        if (event.kind !== "message_added" || event.message.role === "user") return;

        if (turn) {
          for (const entry of transcriptEntries(event.message)) turn.onMessage(entry);
        } else if (event.message.role === "assistant") {
          partialAnswer = "";
          printAnswer(event.message.text);
        }
      },
    },
    publishTrace: session.writeTrace,
    onText(text) {
      if (turn) turn.onText(text);
      else partialAnswer += text;
    },
  });

  if (loopResult.kind === "failed" || loopResult.kind === "cancelled") printAnswer(partialAnswer);

  throwIfAgentRunStopped(loopResult, signal);
}
