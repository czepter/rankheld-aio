// Starts the built worker the way the compose files do: production, and no
// BETTER_AUTH_SECRET. A unit test of the sources cannot see a crash that only
// the bundle has.

import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { Redis } from "ioredis";
import { afterAll, beforeAll, expect, it } from "vitest";

import { WORKER_HEARTBEAT_KEY } from "#server/services/health/worker-heartbeat";
import { resolveTestDatabaseUrlIdempotent } from "#server/test/env";
import { describeIntegration } from "#server/test/harness";
import { buildWorkerBundle } from "#server/test/worker-bundle";

describeIntegration("built worker", () => {
  let bundle: ReturnType<typeof buildWorkerBundle> | undefined;
  let redis: Redis | undefined;
  let child: ChildProcess | undefined;
  let sandbox: string | undefined;
  // A database of its own, so the worker never takes a developer's jobs.
  const redisUrl = new URL(process.env.REDIS_URL ?? "redis://localhost:6379");
  redisUrl.pathname = "/14";

  beforeAll(async () => {
    bundle = buildWorkerBundle();
    redis = new Redis(redisUrl.toString());
    await redis.flushdb();
    sandbox = mkdtempSync(join(tmpdir(), "rankheld-worker-start-"));
  }, 60_000);

  afterAll(async () => {
    if (child && child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
      await once(child, "exit");
    }
    await redis?.flushdb();
    await redis?.quit();
    bundle?.remove();
    if (sandbox) rmSync(sandbox, { recursive: true, force: true });
  });

  it("starts without BETTER_AUTH_SECRET, beats, and stops on SIGTERM", async () => {
    // Built from nothing: whatever the developer or CI exports must not help.
    // The cwd is empty too, because server/db loads a .env from it.
    const worker = spawn(process.execPath, [bundle!.outfile], {
      cwd: sandbox,
      env: {
        NODE_ENV: "production",
        DATABASE_URL: resolveTestDatabaseUrlIdempotent()!,
        REDIS_URL: redisUrl.toString(),
        BETTER_AUTH_URL: "http://localhost:9999",
        PATH: process.env.PATH,
        // Keeps the heartbeat file of a real worker on this machine untouched.
        TMPDIR: sandbox,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child = worker;
    let output = "";
    worker.stdout.on("data", (chunk) => (output += chunk));
    worker.stderr.on("data", (chunk) => (output += chunk));
    const exited = once(worker, "exit");

    const heartbeatFile = join(sandbox!, "rankheld-worker-heartbeat");
    const deadline = Date.now() + 30_000;
    while (
      !existsSync(heartbeatFile) ||
      (await redis!.zcard(WORKER_HEARTBEAT_KEY)) === 0
    ) {
      if (worker.exitCode !== null || Date.now() > deadline) {
        throw new Error(
          `no heartbeat (exit code ${worker.exitCode}):\n${output}`,
        );
      }
      await sleep(100);
    }

    // The worker installs its signal handlers right after the first beat, and
    // logs nothing then. A SIGTERM before that kills it instead of stopping it.
    await sleep(1_000);
    worker.kill("SIGTERM");
    const timeout = sleep(20_000, "timeout", { ref: false });
    const result = await Promise.race([exited, timeout]);
    expect(result, `after SIGTERM:\n${output}`).toEqual([0, null]);
  }, 60_000);
});
