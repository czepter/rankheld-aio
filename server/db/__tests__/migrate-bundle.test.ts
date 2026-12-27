// Starts the migration runner the way a container does: the built bundle, with
// no node_modules it could lean on. In the image the bundle lives under
// .output/server, whose node_modules holds only what Nitro traced, so any bare
// import that is left in the bundle resolves against that partial copy and the
// container does not start (`drizzle-orm/postgres-js/migrator.js` not found).
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const repoRoot = resolve(import.meta.dirname, "../../..");
const workDir = mkdtempSync(join(tmpdir(), "migrate-bundle-"));

afterAll(() => rmSync(workDir, { recursive: true, force: true }));

describe("bundled migration runner", () => {
  it("starts without any installed package", () => {
    const { scripts } = JSON.parse(
      readFileSync(join(repoRoot, "package.json"), "utf8"),
    );
    const bundle = join(workDir, "migrate.mjs");
    const build = scripts["build:migrate"].replace(
      /--outfile=\S+$/,
      `--outfile=${bundle}`,
    );
    expect(build).toContain(bundle);
    execFileSync("sh", ["-c", build], {
      cwd: repoRoot,
      env: {
        ...process.env,
        PATH: `${join(repoRoot, "node_modules/.bin")}:${process.env.PATH}`,
      },
      stdio: "pipe",
    });

    // Imports resolve from the bundle's own directory; the cwd only supplies the
    // migration files. Port 1 refuses the connection, so the run ends at the
    // first query, after every import has been resolved.
    const run = spawnSync(process.execPath, [bundle], {
      cwd: repoRoot,
      env: { DATABASE_URL: "postgres://app:app@127.0.0.1:1/app_test" },
      encoding: "utf8",
      timeout: 30_000,
    });

    expect(run.stderr).not.toContain("ERR_MODULE_NOT_FOUND");
    expect(run.stderr).toContain("ECONNREFUSED");
  }, 60_000);
});
