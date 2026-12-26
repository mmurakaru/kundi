import type { EventEmitter } from "node:events";

export type TerminalStreams = {
  stdin: EventEmitter & {
    isRaw: boolean;
    setRawMode(enabled: boolean): void;
    setEncoding(encoding: BufferEncoding): void;
    pause(): void;
  };
  stdout: EventEmitter & {
    columns: number;
    rows: number;
    write(text: string, callback?: () => void): void;
  };
};

export type Presentation = typeof import("../presentation/terminal-screen.ts");

export type UpdatePresentation = (next: Presentation) => void;
export type BackgroundColor = [red: string, green: string, blue: string];

export type TranscriptEntry =
  | string
  | { prompt: string }
  | { readPath: string }
  | { searchQuery: string; callId: string };

export type TerminalTurn = {
  signal: AbortSignal;
  onProgress: (message: string, callId: string) => void;
  onEffort: (effort: string) => void;
  onText: (text: string) => void;
  onMessage: (entry: TranscriptEntry) => void;
  confirm: (request: string, signal: AbortSignal) => Promise<boolean>;
};

export type DirectoryLabel = { path: string; branch: string };

export type TerminalOptions = {
  onReady?: () => void;
  onExit?: () => void;
  history?: TranscriptEntry[];
  promptAlignment?: "left" | "right" | undefined;
  initialPrompt?: string | undefined;
  directoryLabel: () => Promise<DirectoryLabel>;
  model: string;
  effort: string | undefined;
  signal: AbortSignal;
  submit: (prompt: string, turn: TerminalTurn) => Promise<void>;
};
