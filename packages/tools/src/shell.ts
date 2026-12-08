import { spawn } from "node:child_process";
import { once } from "node:events";
import { stat } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { z } from "zod";
import { resolveWorkspacePath } from "./paths.ts";
import { defineTool } from "./tool-definition.ts";

const MAXIMUM_OUTPUT_BYTES = 16 * 1024;
const SHELL_TIMEOUT_MILLISECONDS = 120_000;
const MAXIMUM_COMMAND_LENGTH = 4096;

export type ShellApproval = (
  request: { readonly command: string; readonly directory: string },
  signal: AbortSignal,
) => Promise<boolean>;

function boundedShellOutput() {
  const chunks: Buffer[] = [];
  let remaining = MAXIMUM_OUTPUT_BYTES;
  let truncated = false;

  return {
    append(chunk: Buffer) {
      if (chunk.length > remaining) truncated = true;

      const prefix = chunk.subarray(0, remaining);

      if (prefix.length) chunks.push(Buffer.from(prefix));

      remaining -= prefix.length;
    },
    read() {
      return { text: Buffer.concat(chunks).toString("utf8"), truncated };
    },
  };
}

async function runApprovedShell(command: string, directory: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const configured = process.env["SHELL"];
  const shell = configured && isAbsolute(configured) ? configured : "/bin/sh";
  const child = spawn(shell, ["-c", command], {
    cwd: directory,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      PATH: process.env["PATH"],
      HOME: process.env["HOME"],
      USER: process.env["USER"],
      LANG: process.env["LANG"],
      LC_ALL: process.env["LC_ALL"],
      PNPM_HOME: process.env["PNPM_HOME"],
    },
  });
  const stdout = boundedShellOutput();
  const stderr = boundedShellOutput();

  child.stdout.on("data", stdout.append);
  child.stderr.on("data", stderr.append);

  const stop = () => {
    if (child.pid === undefined) return;

    try {
      process.kill(-child.pid, "SIGKILL");
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ESRCH") return;

      child.kill("SIGKILL");
    }
  };

  const terminate = () => {
    stop();
    child.stdout.destroy();
    child.stderr.destroy();
  };

  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    terminate();
  }, SHELL_TIMEOUT_MILLISECONDS);

  signal.addEventListener("abort", terminate, { once: true });
  child.once("exit", stop);

  try {
    await once(child, "close");
    signal.throwIfAborted();

    if (timedOut) throw new Error("The shell command timed out after two minutes.");

    const output = stdout.read();
    const errors = stderr.read();

    return {
      exitCode: child.exitCode,
      stdout: output.text,
      stderr: errors.text,
      truncated: output.truncated || errors.truncated,
    };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", terminate);
  }
}

export function createShellTool(root: string, approve: ShellApproval) {
  return defineTool(
    "shell",
    "Run one foreground command in the workspace after the user approves the exact command.",
    z.strictObject({
      command: z.string().trim().min(1).max(MAXIMUM_COMMAND_LENGTH),
      path: z.string().min(1).optional(),
    }),
    async ({ command, path }, signal) => {
      const directory = await resolveWorkspacePath(root, path ?? ".");

      if (!(await stat(directory)).isDirectory()) throw new Error("shell requires a directory.");

      if (!(await approve({ command, directory }, signal)))
        throw new Error("Shell command was declined.");

      return runApprovedShell(command, directory, signal);
    },
  );
}
