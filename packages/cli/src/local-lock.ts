import { mkdir } from "node:fs/promises";
import lockfile from "proper-lockfile";
import { OWNER_ONLY_DIRECTORY_MODE } from "./local-files.ts";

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
