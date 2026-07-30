import type { Logger } from "pino";

import { createLogger } from "#server/infra/logger";

/**
 * Per-job correlation for BullMQ processors.
 *
 * ## Why a WeakMap and not a parameter
 *
 * The bindings a job's lines need (`queue`, `jobId`, `attempt`) are known in
 * exactly one place — `createWorker()` in ../queues.ts, which wraps every
 * processor already. Binding them there is one edit; threading a logger
 * argument through would be sixteen processor signatures, each with its own
 * hand-written job interface (none of which declares `id`, because they were
 * written against `job.data` only), plus every test that calls a processor
 * directly with a plain object literal.
 *
 * So `createWorker` primes this map with the job object as the key, and
 * processors ask for their logger by handing back the same object. The map is
 * weak, so an entry dies with the job it describes — a long-running worker
 * fanning out thousands of page jobs does not accumulate logger references.
 *
 * ## The fallback matters
 *
 * A processor called outside a worker — every unit test does this, and so does
 * the admin "run this task now" path — gets a logger derived from whatever the
 * object actually carries. It is never `undefined` and never throws, because a
 * missing correlation id is not a reason for a processor to fail.
 */

const loggers = new WeakMap<object, Logger>();

function readString(source: object, key: string): string | undefined {
  const value = (source as Record<string, unknown>)[key];
  return typeof value === "string" ? value : undefined;
}

function readNumber(source: object, key: string): number | undefined {
  const value = (source as Record<string, unknown>)[key];
  return typeof value === "number" ? value : undefined;
}

/**
 * Bind a job's correlation fields. Called once per job by createWorker().
 *
 * `attempt` is `attemptsMade + 1` — BullMQ counts attempts already made, so
 * the first run reports 0, and a log line reading "attempt 0" invites the
 * reader to conclude nothing ran.
 */
export function bindJobLogger(
  job: object,
  bindings: { queue: string; jobName?: string },
): Logger {
  const attemptsMade = readNumber(job, "attemptsMade") ?? 0;

  const logger = createLogger({
    queue: bindings.queue,
    jobName: bindings.jobName ?? readString(job, "name") ?? bindings.queue,
    jobId: readString(job, "id") ?? readNumber(job, "id")?.toString(),
    attempt: attemptsMade + 1,
  });

  loggers.set(job, logger);
  return logger;
}

/**
 * The logger for the job currently being processed. Safe to call from any
 * processor, in or out of a worker.
 */
export function jobLogger(job: object): Logger {
  const bound = loggers.get(job);
  if (bound) return bound;

  return createLogger({
    queue: readString(job, "queueName"),
    jobName: readString(job, "name"),
    jobId: readString(job, "id") ?? readNumber(job, "id")?.toString(),
    attempt: (readNumber(job, "attemptsMade") ?? 0) + 1,
  });
}
