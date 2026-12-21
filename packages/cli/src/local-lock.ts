import { mkdir } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import lockfile from "proper-lockfile";
import { OWNER_ONLY_DIRECTORY_MODE } from "./local-files.ts";

const MAXIMUM_RETRIES = 12;

async function acquireLock(
  directory: string,
  signal: AbortSignal | undefined,
  retries = 0,
): Promise<() => Promise<void>> {
  signal?.throwIfAborted();

  try {
    return await lockfile.lock(directory);
  } catch (error) {
    const locked = error instanceof Error && "code" in error && error.code === "ELOCKED";

    if (!locked || retries >= MAXIMUM_RETRIES) throw error;
  }

  const wait = Math.min(1000, Math.round(100 * 1.5 ** retries));

  await delay(wait, undefined, { signal });

  return acquireLock(directory, signal, retries + 1);
}

export async function withLocalLock<Result>(
  directory: string,
  signal: AbortSignal | undefined,
  work: () => Promise<Result>,
): Promise<Result> {
  await mkdir(directory, { recursive: true, mode: OWNER_ONLY_DIRECTORY_MODE });

  const release = await acquireLock(directory, signal).catch((error) => {
    signal?.throwIfAborted();

    throw error;
  });

  try {
    signal?.throwIfAborted();

    return await work();
  } finally {
    await release();
  }
}
