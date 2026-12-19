import { setTimeout as delay } from "node:timers/promises";
import type { ViteDevServer } from "vite";
import * as initialPresentation from "../presentation/terminal-screen.ts";
import { startTerminal } from "./terminal.ts";
import type { TerminalOptions, UpdatePresentation } from "./terminal.types.ts";

export { escapeTerminalControls } from "./terminal-text.ts";
export type { TerminalOptions, TerminalTurn, TranscriptEntry } from "./terminal.types.ts";

const FIRST_FRAME_DELAY = 16;

export async function runTerminal(options: TerminalOptions): Promise<void> {
  let server: ViteDevServer | undefined;

  function onExit() {
    options.onExit?.();

    if (process.env["WATCH_REPORT_DEPENDENCIES"] === "1") {
      process.kill(process.ppid, "SIGINT");
    }
  }

  async function enableHotReload(update: UpdatePresentation) {
    await delay(FIRST_FRAME_DELAY);
    const { createServer, isRunnableDevEnvironment } = await import("vite");

    server = await createServer({
      root: import.meta.dirname + "/..",
      configFile: false,
      envFile: false,
      appType: "custom",
      clearScreen: false,
      logLevel: "silent",
      server: { middlewareMode: true, ws: false },
      optimizeDeps: { noDiscovery: true },
    });

    const environment = server.environments.ssr;

    if (!isRunnableDevEnvironment(environment)) {
      throw new Error("Vite module runner unavailable.");
    }

    const { presentation, subscribe } = await environment.runner.import<
      typeof import("./terminal-presentation.ts")
    >("/src/terminal-presentation.ts");

    update(presentation);
    subscribe(update);
  }

  try {
    await startTerminal({ ...options, onExit }, initialPresentation, enableHotReload);
  } finally {
    await server?.close();
  }
}
