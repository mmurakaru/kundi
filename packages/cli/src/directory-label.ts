import { lstatSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, sep } from "node:path";
import { promisify } from "node:util";

function checkoutBranch(directory: string) {
  if (process.env["GIT_DIR"] || process.env["GIT_COMMON_DIR"]) return;

  const head = join(directory, ".git", "HEAD");

  try {
    const file = lstatSync(head, { throwIfNoEntry: false });

    if (!file?.isFile() || file.size > 4096) return;

    return /^ref: refs\/heads\/(\S+)$/.exec(readFileSync(head, "utf8").trimEnd())?.[1];
  } catch {
    return undefined;
  }
}

export async function directoryLabel(directory: string) {
  const home = homedir();
  const path =
    directory === home || directory.startsWith(home + sep)
      ? "~" + directory.slice(home.length)
      : directory;

  const currentBranch = checkoutBranch(directory);

  if (currentBranch) return { path, branch: currentBranch };

  try {
    const { execFile } = await import("node:child_process");
    const { stdout } = await promisify(execFile)("git", ["branch", "--show-current"], {
      cwd: directory,
      timeout: 1000,
    });
    const branch = stdout.trimEnd();

    return { path, branch };
  } catch {
    return { path, branch: "" };
  }
}
