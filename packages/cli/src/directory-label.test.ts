import { execFile } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { expect, it } from "vitest";
import { createProviderTestDirectory } from "../test/provider-test-fixtures.ts";
import { directoryLabel } from "./directory-label.ts";

it("includes the current branch only when Git reports one", async () => {
  const directory = await createProviderTestDirectory();
  const { path, branch } = await directoryLabel(directory);

  expect(branch).toBe("");
  expect(basename(path)).toBe(basename(directory));
  await promisify(execFile)("git", ["init", "--initial-branch=feature/footer"], { cwd: directory });
  expect(await directoryLabel(directory)).toEqual({ path, branch: "feature/footer" });

  const nested = join(directory, "nested");

  await mkdir(nested);
  expect(await directoryLabel(nested)).toEqual({
    path: join(path, "nested"),
    branch: "feature/footer",
  });
});
