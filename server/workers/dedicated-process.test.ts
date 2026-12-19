import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

function readRepoFile(path: string) {
  return readFileSync(resolve(repoRoot, path), "utf8");
}

describe("dedicated worker process wiring", () => {
  it("does not boot BullMQ workers from the Nitro plugin process", () => {
    expect(existsSync(resolve(repoRoot, "server/plugins/workers.ts"))).toBe(
      false,
    );
  });

  it("exposes separate dev commands for the Nuxt server and workers", () => {
    const packageJson = JSON.parse(readRepoFile("package.json")) as {
      scripts: Record<string, string>;
    };

    expect(packageJson.scripts.dev).toContain(
      "nuxt dev --host 127.0.0.1 --port 9999",
    );
    expect(packageJson.scripts.dev).not.toContain("server/workers");
    expect(packageJson.scripts["dev:worker"]).toContain(
      "tsx watch --clear-screen=false server/workers/index.ts",
    );
    expect(packageJson.scripts["dev:all"]).toBe(
      'pnpm run --parallel "/^dev$|^dev:worker$/"',
    );
  });

  it("builds the production worker entry outside the Nuxt server bundle", () => {
    const packageJson = JSON.parse(readRepoFile("package.json")) as {
      scripts: Record<string, string>;
    };

    expect(packageJson.scripts.build).toBe("nuxt build && pnpm build:worker");
    expect(packageJson.scripts["build:worker"]).toContain(
      "--outfile=.output/server/workers/index.mjs",
    );
    expect(packageJson.scripts["build:worker"]).toContain(
      "server/workers/index.ts",
    );
  });

  it("boots workers and cron schedules when the worker entry is run directly", () => {
    const workerEntry = readRepoFile("server/workers/index.ts");

    expect(workerEntry).toContain("await startWorkers();");
    expect(workerEntry).toContain('process.on("SIGTERM"');
    expect(workerEntry).toContain('process.on("SIGINT"');
    expect(workerEntry).toContain("scheduleDailyPageDiscovery");
    expect(workerEntry).toContain("scheduleGscFreshnessProbe");
    expect(workerEntry).toContain("scheduleWeeklyRenderingDetection");
    expect(workerEntry).toContain("scheduleMonthlyCloudCwv");
    expect(workerEntry).toContain("scheduleMonthlyT2Derivation");
    expect(workerEntry).toContain("scheduleBingSync");
  });
});
