import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import lockfile from "proper-lockfile";

export const OWNER_ONLY_FILE_MODE = 0o600;
export const OWNER_ONLY_DIRECTORY_MODE = 0o700;

export function kundiDirectory(directory: "config" | "state"): string {
  const configured =
    directory === "config" ? process.env["XDG_CONFIG_HOME"] : process.env["XDG_STATE_HOME"];
  const fallback =
    directory === "config" ? join(homedir(), ".config") : join(homedir(), ".local", "state");

  return join(configured && isAbsolute(configured) ? configured : fallback, "kundi");
}

export async function readLocalFile(filename: string): Promise<string | undefined> {
  try {
    return await readFile(filename, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;

    throw error;
  }
}

export async function writeLocalFile(filename: string, content: string): Promise<void> {
  const temporary = `${filename}.${randomUUID()}.tmp`;

  await mkdir(dirname(filename), { recursive: true, mode: OWNER_ONLY_DIRECTORY_MODE });

  const file = await open(temporary, "wx", OWNER_ONLY_FILE_MODE);

  try {
    try {
      await file.writeFile(content);
    } finally {
      await file.close();
    }

    await rename(temporary, filename);
  } finally {
    await rm(temporary, { force: true });
  }
}

export async function withLocalLock<Result>(
  directory: string,
  work: () => Promise<Result>,
): Promise<Result> {
  await mkdir(directory, { recursive: true, mode: OWNER_ONLY_DIRECTORY_MODE });

  const release = await lockfile.lock(directory, {
    retries: { retries: 12, factor: 1.5, minTimeout: 100, maxTimeout: 1000 },
  });

  try {
    return await work();
  } finally {
    await release();
  }
}
