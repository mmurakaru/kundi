import { execFileSync } from "node:child_process";
import { chmod, copyFile, cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { rolldown } from "rolldown";
import workspaceManifest from "../package.json" with { type: "json" };
import cliManifest from "../packages/cli/package.json" with { type: "json" };

const CLI_EXECUTABLE_MODE = 0o755;

const destination = resolve(process.argv[2] ?? "dist/npm");
const packageDirectory = await mkdtemp(join(tmpdir(), "kundi-npm-"));
const declarations = await mkdtemp(join(tmpdir(), "kundi-types-"));
const executable = join(packageDirectory, "kundi.mjs");
const dependencies = Object.fromEntries(
  Object.entries(cliManifest.dependencies).filter(
    ([, version]) => !version.startsWith("workspace:"),
  ),
);

try {
  execFileSync(
    "tsc",
    [
      "--project",
      resolve(import.meta.dirname, "../packages/cli/tsconfig.agent.json"),
      "--outDir",
      declarations,
    ],
    { stdio: "inherit" },
  );

  await cp(join(declarations, "agent"), join(packageDirectory, "agent"), { recursive: true });
  await mkdir(join(packageDirectory, "cli/src"), { recursive: true });

  await Promise.all(
    ["agent.d.ts", "create-agent.d.ts"].map((file) =>
      copyFile(join(declarations, "cli/src", file), join(packageDirectory, "cli/src", file)),
    ),
  );

  const bundle = await rolldown({
    input: {
      kundi: resolve(import.meta.dirname, "../packages/cli/src/cli.ts"),
      agent: resolve(import.meta.dirname, "../packages/cli/src/agent.ts"),
    },
    platform: "node",
    transform: { target: "node24" },
    external: Object.keys(dependencies),
  });

  try {
    await bundle.write({
      dir: packageDirectory,
      entryFileNames: "[name].mjs",
      chunkFileNames: "chunks/[name]-[hash].mjs",
      format: "esm",
    });
  } finally {
    await bundle.close();
  }
  await chmod(executable, CLI_EXECUTABLE_MODE);
  await cp(new URL("../packages/cli/sounds/", import.meta.url), join(packageDirectory, "sounds"), {
    recursive: true,
  });
  await copyFile(new URL("../LICENSE", import.meta.url), join(packageDirectory, "LICENSE"));
  await copyFile(new URL("../README.md", import.meta.url), join(packageDirectory, "README.md"));

  const packageManifest = {
    name: "@90percent/kundi",
    version: cliManifest.version,
    license: workspaceManifest.license,
    type: "module",
    exports: {
      "./agent": {
        types: "./cli/src/agent.d.ts",
        import: "./agent.mjs",
      },
    },
    description: "A lean coding agent.",
    repository: {
      type: "git",
      url: "git+https://github.com/mmurakaru/kundi.git",
      directory: "packages/cli",
    },
    bin: { kundi: "./kundi.mjs" },
    engines: workspaceManifest.engines,
    dependencies,
  };

  await writeFile(
    join(packageDirectory, "package.json"),
    `${JSON.stringify(packageManifest, null, 2)}\n`,
  );
  await mkdir(destination, { recursive: true });
  execFileSync("npm", ["pack", "--ignore-scripts", "--pack-destination", destination], {
    cwd: packageDirectory,
    stdio: "inherit",
  });
} finally {
  await rm(declarations, { recursive: true, force: true });
  await rm(packageDirectory, { recursive: true, force: true });
}
