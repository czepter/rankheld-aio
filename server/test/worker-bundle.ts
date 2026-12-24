import { execSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));

/** esbuild's metafile, as far as the tests read it. Keys are repo-relative. */
export type Metafile = {
  inputs: Record<string, { imports: { path: string }[] }>;
};

/**
 * Builds the worker with the command `pnpm build:worker` ships, changing only
 * where it writes, so that a flag added there is tested too.
 *
 * The output stays inside the repo (gitignored .tmp/), because the externals
 * (bullmq, pino, ...) have to resolve from node_modules.
 */
export function buildWorkerBundle() {
  const { scripts } = JSON.parse(
    readFileSync(join(repoRoot, "package.json"), "utf8"),
  ) as { scripts: Record<string, string> };
  const shipped = scripts["build:worker"]!.split(" && ")[0]!;
  if (!shipped.startsWith("esbuild server/workers/index.ts ")) {
    throw new Error(
      `build:worker no longer starts with the worker: ${shipped}`,
    );
  }

  mkdirSync(join(repoRoot, ".tmp"), { recursive: true });
  const dir = mkdtempSync(join(repoRoot, ".tmp", "worker-bundle-"));
  const outfile = join(dir, "index.mjs");
  const metafile = join(dir, "meta.json");
  const command = shipped.replace(/--outfile=\S+/, `--outfile="${outfile}"`);
  if (command === shipped) throw new Error("build:worker has no --outfile");

  execSync(`${command} --metafile="${metafile}" --log-level=warning`, {
    cwd: repoRoot,
    env: {
      ...process.env,
      PATH: `${resolve(repoRoot, "node_modules/.bin")}${delimiter}${process.env.PATH}`,
    },
    stdio: "pipe",
  });

  return {
    outfile,
    metafile: JSON.parse(readFileSync(metafile, "utf8")) as Metafile,
    remove: () => rmSync(dir, { recursive: true, force: true }),
  };
}

/** One chain of imports from the worker entry to `target`, for a failure message. */
export function importChain({ inputs }: Metafile, target: string): string {
  const entry = "server/workers/index.ts";
  const parent = new Map<string, string | null>([[entry, null]]);
  const queue = [entry];
  for (const file of queue) {
    for (const { path } of inputs[file]?.imports ?? []) {
      if (parent.has(path)) continue;
      parent.set(path, file);
      queue.push(path);
    }
  }
  const chain: string[] = [];
  for (let at: string | null | undefined = target; at; at = parent.get(at)) {
    chain.unshift(at);
  }
  return chain.join("\n  -> ");
}
