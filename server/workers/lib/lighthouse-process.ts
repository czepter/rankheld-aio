import { fork, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { LighthouseJob } from "./lighthouse-session";

export type LighthouseRequest =
  { type: "run"; job: LighthouseJob } | { type: "abort" };

export type LighthouseReply = { lhr: unknown } | { error: string };

/** Time the child gets to close its browser before it is killed. */
const CLOSE_GRACE_MS = 10_000;

/**
 * Where the build puts the child, seen from the bundled worker. Not under
 * `.output/server`: the web build writes empty `lighthouse` and
 * `puppeteer-core` stubs to `.output/server/node_modules`, which would be found
 * before the real packages.
 */
export const BUILT_CHILD = "../../lighthouse/child.mjs";

/** The bundled child, or the source file when run through `tsx`. */
function childEntry(): string {
  const built = new URL(BUILT_CHILD, import.meta.url);
  return fileURLToPath(
    existsSync(built)
      ? built
      : new URL("../lighthouse-child.ts", import.meta.url),
  );
}

export type StartChild = () => ChildProcess;

const startChild: StartChild = () =>
  fork(childEntry(), {
    // Lighthouse reads untrusted pages; it gets none of the worker's secrets.
    env: { NODE_ENV: process.env.NODE_ENV, PATH: process.env.PATH },
  });

export function runInLighthouseProcess(
  job: LighthouseJob,
  signal: AbortSignal,
  start: StartChild = startChild,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();

    const child = start();
    let reply: LighthouseReply | undefined;
    let killTimer: NodeJS.Timeout | undefined;

    const send = (message: LighthouseRequest) => {
      // A child that is already gone is reported by its "exit".
      child.send(message, () => {});
    };
    const onAbort = () => {
      send({ type: "abort" });
      killTimer = setTimeout(() => child.kill("SIGKILL"), CLOSE_GRACE_MS);
    };
    const settle = (outcome: () => void) => {
      signal.removeEventListener("abort", onAbort);
      clearTimeout(killTimer);
      outcome();
    };

    child.on("message", (message: LighthouseReply) => {
      reply = message;
    });
    child.on("error", (error) => {
      child.kill("SIGKILL");
      settle(() => reject(error));
    });
    child.on("exit", (code, killedBy) => {
      settle(() => {
        // A result that made it is kept, whatever the clock says by now.
        if (reply && "lhr" in reply) resolve(reply.lhr);
        else if (signal.aborted) reject(signal.reason);
        else if (reply) reject(new Error(reply.error));
        else {
          reject(new Error(`Lighthouse process ended (${killedBy ?? code})`));
        }
      });
    });

    signal.addEventListener("abort", onAbort, { once: true });
    send({ type: "run", job });
  });
}
