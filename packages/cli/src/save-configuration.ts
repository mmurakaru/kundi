import { dirname } from "node:path";
import { type Configuration, configurationFile, readConfiguration } from "./configuration.ts";
import { writeLocalFile } from "./local-files.ts";
import { withLocalLock } from "./local-lock.ts";

export async function saveConfiguration(settings: Configuration, signal: AbortSignal) {
  await withLocalLock(dirname(configurationFile), signal, async () => {
    signal.throwIfAborted();
    const saved = await readConfiguration();

    await writeLocalFile(configurationFile, JSON.stringify({ ...saved, ...settings }));
  });
}
