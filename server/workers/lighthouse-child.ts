// One Lighthouse run in a process of its own, started by
// `lib/lighthouse-process.ts`: Lighthouse cannot run twice in one process, and
// working through a trace would hold up every other job of the worker.

import {
  runGuardedLighthouse,
  type LighthouseJob,
} from "./lib/lighthouse-session";

import type {
  LighthouseReply,
  LighthouseRequest,
} from "./lib/lighthouse-process";

const abort = new AbortController();

function reply(message: LighthouseReply): void {
  if (!process.send) process.exit(1);
  process.send(message, undefined, undefined, () => process.exit(0));
}

async function run(job: LighthouseJob): Promise<void> {
  try {
    reply({ lhr: await runGuardedLighthouse(job, abort.signal) });
  } catch (error) {
    reply({ error: error instanceof Error ? error.message : String(error) });
  }
}

process.on("message", (message: LighthouseRequest) => {
  if (message.type === "run") void run(message.job);
  else abort.abort();
});

// The worker is gone: close the browser, then end.
process.on("disconnect", () => {
  abort.abort();
  setTimeout(() => process.exit(1), 10_000).unref();
});
