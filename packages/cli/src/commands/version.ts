import { readFileSync } from "node:fs";
import { findPackageJSON } from "node:module";
import { stdout } from "node:process";
import { z } from "zod";
import type { CommandContext } from "../command.types.ts";
import { VERSION_HELP_TEXT } from "../help.ts";

export async function run({ commandArguments, values }: CommandContext) {
  if (values.help) {
    stdout.write(VERSION_HELP_TEXT);

    return;
  }

  if (commandArguments.length > 0 || values.provider !== undefined || values.model !== undefined) {
    throw new Error("Usage: kundi version");
  }

  const manifestPath = findPackageJSON(import.meta.url);

  if (!manifestPath) throw new Error("Kundi package manifest was not found.");

  const versionManifest = z.object({ version: z.string().min(1) });
  const { version } = versionManifest.parse(JSON.parse(readFileSync(manifestPath, "utf8")));

  stdout.write(`${version}\n`);
}
