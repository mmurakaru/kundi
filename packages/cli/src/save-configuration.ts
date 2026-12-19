import { dirname } from "node:path";
import { configurationFile, readConfiguration } from "./configuration.ts";
import { writeLocalFile } from "./local-files.ts";
import { withLocalLock } from "./local-lock.ts";
import type { ProviderName } from "./providers/defaults.ts";

export async function saveDefaultProvider(provider: ProviderName, signal: AbortSignal) {
  await withLocalLock(dirname(configurationFile), async () => {
    signal.throwIfAborted();
    const saved = await readConfiguration();

    await writeLocalFile(configurationFile, JSON.stringify({ ...saved, provider }));
  });
}
