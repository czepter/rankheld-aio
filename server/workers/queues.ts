import { DelayedError, Queue, Worker } from "bullmq";
import type { DefaultJobOptions } from "bullmq";
import {
  recordWorkerStart,
  recordWorkerComplete,
  recordWorkerFailure,
} from "#server/utils/metrics";
import { recordWorkerTaskEvent } from "#server/services/observability/worker-task-audit";
import { getBullConnection } from "#server/infra/redis";
import { captureError } from "#server/infra/sentry";
import { bindJobLogger } from "./lib/job-logger";

/** BullMQ expresses retention ages in seconds. */
const HOUR = 3_600;
const DAY = 24 * HOUR;

/**
 * The single retry + retention policy. Read this before adding an options
 * object to a `.add()` call.
 *
 * ## Why it lives here
 *
 * Every queue used to be constructed bare — `new Queue(name, { connection })`
 * with no `defaultJobOptions` — and the options were instead copy-pasted into
 * roughly twenty `.add()` calls. Three things followed, all of them observed
 * rather than hypothetical:
 *
 *  - `removeOnFail` appeared nowhere in the codebase, while `removeOnComplete:
 *    true` appeared at every one of those call sites. That is the inversion of
 *    what you want: successes (uninteresting) were discarded and failures (the
 *    only jobs worth reading) accumulated in Redis forever. On a self-hosted
 *    Redis with no eviction that grows until the box does something about it.
 *  - The ~40 `.add()` calls that carried no options at all silently ran at
 *    BullMQ's default of `attempts: 1`, i.e. no retry, in places the author
 *    plainly assumed one (the cache-warm fan-out, for instance).
 *  - The copies drifted. `attempts` was 2 in the cron scheduler and 3 in the
 *    GSC utils; `backoff.delay` was 5000 next to 2000, with no rule that
 *    explained which was which.
 *
 * Queue-level `defaultJobOptions` is the fix for all three at once. BullMQ
 * merges them per job as `{ ...queue.jobsOpts, ...opts }` (shallow), so a call
 * site that genuinely differs can still override one key — see `priority` at
 * the GSC enqueue sites — without restating the policy.
 *
 * ## The policy
 *
 * Almost every job here is network I/O against GSC, DataForSEO or an arbitrary
 * customer URL, so the failure being defended against is a transient one:
 * three attempts, exponentially backed off from 5s (5s, 10s, 20s), rides out a
 * blip without turning a real outage into a retry storm.
 *
 * Retention is bounded on BOTH sides, by age and by count, because either
 * bound alone fails in one direction: an age-only bound lets a fan-out burst
 * blow up Redis inside the window, and a count-only bound quietly keeps stale
 * jobs on a queue that runs monthly. Completed jobs live a day — long enough
 * for the admin worker views to show "what ran last night" — and failures live
 * two weeks, which is the point of the exercise: they stay debuggable and they
 * stay bounded. `removeOnFail: true` would discard them entirely and is never
 * the right answer here.
 *
 * Ages are in SECONDS (BullMQ's unit), not milliseconds; `backoff.delay` is in
 * milliseconds. They are genuinely different units in the same object.
 */
const DEFAULT_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: "exponential", delay: 5_000 },
  removeOnComplete: { age: 1 * DAY, count: 1_000 },
  removeOnFail: { age: 14 * DAY, count: 1_000 },
} as const satisfies DefaultJobOptions;

/**
 * `UnrecoverableError` (thrown by five processors via
 * `server/workers/lib/job-failures.ts`) is unaffected by any of this: BullMQ's
 * Worker checks for it before consulting `attempts`, so a dead-lettered job
 * still fails on the first try. `attempts: 3` is the policy for errors that
 * were NOT classified as permanent.
 */

/**
 * Per-queue deviations. Every entry needs a reason that is about the work the
 * queue does, not about taste — otherwise it belongs in the defaults.
 */
const QUEUE_DEFINITIONS = {
  /**
   * The 16-month onboarding backfill: concurrency 1, one job per level and
   * three-month window (42 for a full property), and hard-limited by Google's
   * quota. A quota refusal costs no attempt: the processor moves the job to the
   * delayed set for 15 minutes to 4 hours. The attempts are for other failures,
   * with a backoff from a minute (1m, 2m, 4m). Retention is long and narrow: a
   * property is backfilled roughly once, so each failure is exactly the kind
   * that turns into a support ticket about a new project showing no data.
   */
  gscBackfill: {
    name: "gsc-backfill",
    jobOptions: {
      backoff: { type: "exponential", delay: 60_000 },
      removeOnComplete: { age: 7 * DAY, count: 500 },
      removeOnFail: { age: 30 * DAY, count: 500 },
    },
  },
  /**
   * Google Analytics (RANKH-65). The 14-month backfill is month by month and
   * hard-limited by the property's token quota, so, like the Search Console
   * backfill, a retry starts after a minute rather than 5s. The nightly run
   * refetches five days and takes the defaults.
   */
  gaBackfill: {
    name: "ga-backfill",
    jobOptions: {
      backoff: { type: "exponential", delay: 60_000 },
      removeOnComplete: { age: 7 * DAY, count: 100 },
      removeOnFail: { age: 30 * DAY, count: 100 },
    },
  },
  gaIncremental: { name: "ga-incremental", jobOptions: {} },
  /**
   * Bing Webmaster sync. The API has no date windows, so one job is both the
   * first fetch and the nightly one. Bing throttles per user, so a retry
   * starts after a minute rather than 5s.
   */
  bingSync: {
    name: "bing-sync",
    jobOptions: {
      backoff: { type: "exponential", delay: 60_000 },
      removeOnComplete: { age: 7 * DAY, count: 100 },
      removeOnFail: { age: 30 * DAY, count: 100 },
    },
  },
  gscFreshnessProbe: { name: "gsc-freshness-probe", jobOptions: {} },
  gscIncremental: { name: "gsc-incremental", jobOptions: {} },
  /**
   * Search Console's sitemaps and URL inspections for one property. A run is
   * several minutes of paced calls (600 inspections at 150 ms or more apart),
   * and each result is written as it arrives, so a retry resumes where the
   * last attempt stopped. The backoff starts at a minute: a quota or an
   * outage does not clear in seconds.
   */
  gscSiteHealth: {
    name: "gsc-site-health",
    jobOptions: {
      backoff: { type: "exponential", delay: 60_000 },
      removeOnComplete: { age: 7 * DAY, count: 200 },
      removeOnFail: { age: 30 * DAY, count: 200 },
    },
  },
  pageDiscovery: { name: "page-discovery", jobOptions: {} },
  renderingDetect: { name: "rendering-detect", jobOptions: {} },

  /**
   * page-status-check and cwv-on-discovery both fan out one job per discovered
   * page, so a single crawl of a large site enqueues thousands where the other
   * queues enqueue one. The retry policy is the default — these are ordinary
   * HTTP fetches — but completed retention is shortened, because a day of a
   * queue at this volume is all eviction and no signal anyway. Failures get a
   * higher count than the default so one bad crawl's worth of them survives
   * together instead of the first half being evicted by the second.
   */
  pageStatusCheck: {
    name: "page-status-check",
    jobOptions: {
      removeOnComplete: { age: 6 * HOUR, count: 500 },
      removeOnFail: { age: 7 * DAY, count: 2_000 },
    },
  },
  cwvScheduled: { name: "cwv-scheduled", jobOptions: {} },
  cwvOnDiscovery: {
    name: "cwv-on-discovery",
    jobOptions: {
      removeOnComplete: { age: 6 * HOUR, count: 500 },
      removeOnFail: { age: 7 * DAY, count: 2_000 },
    },
  },
  unassignedKeywordDerive: {
    name: "unassigned-keyword-derive",
    jobOptions: {},
  },
  t2Derive: { name: "t2-derive", jobOptions: {} },
  /**
   * Brand / non-brand rollup of the Search Console query levels (RANKH-62):
   * after every sync for the synced days, and as a full rebuild when the brand
   * rules change. Reads and writes only our own tables, so the default retry
   * fits; a retry resumes safely because every range is deleted and rebuilt in
   * one transaction.
   */
  brandRollup: { name: "brand-rollup", jobOptions: {} },

  /**
   * Daily OnPage rollup. No custom retention: one job a day, and knowing
   * whether last week's rollup ran is exactly the kind of question the default
   * history exists to answer.
   */
  onpageRollup: { name: "onpage-rollup", jobOptions: {} },

  /**
   * The two notification fan-outs. Both send email, so a retry that re-walks
   * the projects must not re-send: the per-project Redis reservation in
   * server/services/notifications/dedupe.ts is what makes `attempts: 3` safe
   * here. Retention is the default — "did last Monday's report go out" is
   * exactly the question the history exists to answer.
   */
  rankingSummary: { name: "ranking-summary", jobOptions: {} },
  rankingAlerts: { name: "ranking-alerts", jobOptions: {} },

  /**
   * "Maßnahmen": the daily fan-out and the per-project recomputations that an
   * audit run, a CWV batch, a new tracked keyword or a Search Console sync
   * ask for. Pure reads and one write transaction, so the default retry
   * policy fits; duplicates are dropped at `.add()` (see
   * services/recommendations/enqueue.ts).
   */
  recommendations: { name: "recommendations", jobOptions: {} },

  /**
   * Page-level search opportunities (RANKH-66): the nightly fan-out and the
   * per-project ranking. Reads two aggregates, writes one transaction, so the
   * default retry policy fits (see services/performance/
   * search-opportunities-enqueue.ts).
   */
  searchOpportunities: { name: "search-opportunities", jobOptions: {} },

  /**
   * Cache warming is the one genuinely disposable queue: it recomputes a
   * derived cache that the next t2-derive completion will recompute anyway,
   * and a miss costs a slow dashboard load, not data. Two attempts, and both
   * retentions are short — a cache-warm job from last Tuesday tells nobody
   * anything.
   */
  cacheWarm: {
    name: "cache-warm",
    jobOptions: {
      attempts: 2,
      removeOnComplete: { age: 1 * HOUR, count: 200 },
      removeOnFail: { age: 3 * DAY, count: 200 },
    },
  },

  /**
   * SERP rank tracker (Phase 1). serpEnqueue dedups technical units and
   * dispatches DataForSEO standard tasks; serpDerive rolls raw rankings into
   * per-project snapshots; serpVolume runs monthly; serpReconcile is the
   * postback fallback.
   *
   * serpEnqueue, serpVolume and dataforseoLocationsSync are the three that
   * spend money: they POST tasks to DataForSEO, and a task that was accepted
   * before the failure has already been billed whether or not we saw the
   * response. So retrying is deliberately conservative — two attempts, backed
   * off 30s rather than 5s, on the theory that if the vendor is unhealthy we
   * would rather the job fail visibly than re-dispatch a paid batch three
   * times. Their failures are kept a month for the same reason: reconciling a
   * DataForSEO invoice against what we actually asked for needs the job rows.
   *
   * serpDerive and serpReconcile take the defaults — they only read back
   * results we already paid for, and are idempotent.
   */
  serpEnqueue: {
    name: "serp-enqueue",
    jobOptions: {
      attempts: 2,
      backoff: { type: "exponential", delay: 30_000 },
      removeOnFail: { age: 30 * DAY, count: 1_000 },
    },
  },
  /**
   * The hourly same-day catch-up of the daily run (RANKH-161). It posts paid
   * tasks through serpEnqueue's path, so serpEnqueue's policy. The job catches
   * provider failures itself (the next hour is its retry); what reaches the
   * queue is a database or Redis failure, and a second attempt cannot pay
   * twice: the same-day claim keeps a posted unit from being posted again.
   */
  serpCatchUp: {
    name: "serp-catch-up",
    jobOptions: {
      attempts: 2,
      backoff: { type: "exponential", delay: 30_000 },
      removeOnFail: { age: 30 * DAY, count: 1_000 },
    },
  },
  serpDerive: { name: "serp-derive", jobOptions: {} },
  serpVolume: {
    name: "serp-volume",
    jobOptions: {
      attempts: 2,
      backoff: { type: "exponential", delay: 30_000 },
      removeOnFail: { age: 30 * DAY, count: 1_000 },
    },
  },
  serpReconcile: { name: "serp-reconcile", jobOptions: {} },
  /**
   * The history of a project's domain in `serp_own_positions`, after it
   * started tracking units or changed its domain. Reads stored rankings only,
   * costs nothing and is idempotent, so the defaults fit; a missed job is
   * caught by the nightly maintenance run, and readers compute the days it has
   * not stored yet.
   */
  serpOwnPositions: { name: "serp-own-positions", jobOptions: {} },
  /**
   * One job per delivered result page preview task (RANKH-51): the postback
   * route only enqueues it, the job fetches the task, resolves goto links and
   * stores the read. `task_get` is free and the import is idempotent per task,
   * so the default retry policy fits; the stale sweep catches what a failed
   * job leaves behind.
   */
  serpPreviewImport: { name: "serp-preview-import", jobOptions: {} },
  dataforseoLocationsSync: {
    name: "dataforseo-locations-sync",
    jobOptions: {
      attempts: 2,
      backoff: { type: "exponential", delay: 30_000 },
      removeOnFail: { age: 30 * DAY, count: 1_000 },
    },
  },

  /**
   * One job per audit run, hours long at most. The default retries are safe: a
   * run that recorded its failure is no longer active, so a retry does nothing,
   * and one whose failure could not be recorded is resumed.
   */
  siteAudit: { name: "site-audit", jobOptions: {} },
  /** Starts due schedules; apart, so that long runs cannot hold it back. */
  siteAuditTick: { name: "site-audit-tick", jobOptions: {} },

  /**
   * One job per saved/tracked keyword metric refresh. A retry is safe: the run
   * stores its plan and progress, continues with the next batch, and never
   * sends the batch that was in flight again (a call that may already have
   * been billed). Two attempts, the second after 30s.
   */
  keywordMetricsRefresh: {
    name: "keyword-metrics-refresh",
    jobOptions: {
      attempts: 2,
      backoff: { type: "exponential", delay: 30_000 },
    },
  },

  /**
   * Daily housekeeping that belongs to no feature: expired provider cache rows,
   * old cost-ledger entries (and, with the spend limits, expired reservations).
   * Idempotent deletes, so the default retry policy fits.
   */
  maintenance: { name: "maintenance", jobOptions: {} },

  /**
   * One Lighthouse measurement of a page of an audit run, at most 20 a run.
   * Runs one at a time (concurrency 1, see workers/index.ts), as does every
   * browser call of the worker (one browser slot). A measurement
   * that failed is tried once more, later: the page may only have been busy.
   */
  auditLighthouse: {
    name: "audit-lighthouse",
    jobOptions: {
      attempts: 2,
      backoff: { type: "exponential", delay: 30_000 },
      removeOnComplete: { age: 6 * HOUR, count: 200 },
      removeOnFail: { age: 7 * DAY, count: 500 },
    },
  },

  /**
   * One Seitenvergleich: the fetch and reading of up to three pages and nine
   * Lighthouse runs, started by a button press. Worker concurrency 1
   * (workers/index.ts); the browser slot is the shared one of browserless.ts,
   * which the CWV workers wait on too. The run keeps its progress per page row,
   * so a retry resumes with the pages that are not finished. The second attempt
   * comes after 30 s; a page that was blocked or failed is final.
   */
  pageComparison: {
    name: "page-comparison",
    jobOptions: {
      attempts: 2,
      backoff: { type: "exponential", delay: 30_000 },
      removeOnComplete: { age: 6 * HOUR, count: 200 },
      removeOnFail: { age: 7 * DAY, count: 500 },
    },
  },

  /**
   * Tells the search engines about a project's new and changed sitemap URLs,
   * once per crawl. The default retry is safe: what was accepted is recorded
   * per URL, so a retry sends only what is still pending.
   */
  indexnowAutoSubmit: { name: "indexnow-auto-submit", jobOptions: {} },

  /**
   * The own-domain backlink archive (RANKH-54): a fan-out job that enqueues one
   * job per due project, and those jobs. The fan-out may retry (it only lists
   * and enqueues, with one job id per project and day). A project job sends a
   * paid request and is added with `attempts: 1`, see the processor: a request
   * that may have been billed is never sent again by a retry.
   */
  backlinkArchive: { name: "backlink-archive", jobOptions: {} },

  /**
   * The domain watch (RANKH-88): like the backlink archive, a fan-out job and
   * one job per due project; a project job is added with `attempts: 1`.
   */
  domainWatch: { name: "domain-watch", jobOptions: {} },

  /**
   * Deleting an account (RANKH-109). One resumable job per account, so a retry
   * continues where the last attempt stopped; the sweep in the cron scheduler
   * picks up what all attempts left unfinished.
   */
  accountDelete: {
    name: "account-delete",
    jobOptions: { backoff: { type: "exponential", delay: 30_000 } },
  },

  /**
   * AI visibility (RANKH-110): the weekly fan-out and one job per project and
   * week, added with `attempts: 1`. The sweep fetches answers that are free to
   * read and is idempotent, so the defaults fit it; it runs every few minutes,
   * so completed jobs are kept briefly.
   */
  aiVisibilityRun: { name: "ai-visibility-run", jobOptions: {} },
  aiVisibilitySweep: {
    name: "ai-visibility-sweep",
    jobOptions: { removeOnComplete: { age: 1 * HOUR, count: 100 } },
  },
} as const satisfies Record<
  string,
  { name: string; jobOptions: DefaultJobOptions }
>;

export type QueueKey = keyof typeof QUEUE_DEFINITIONS;

/**
 * The resolved policy per queue, exported so it can be asserted on rather than
 * reviewed. `server/workers/queues.test.ts` walks this and fails if any queue
 * ends up without a bounded `removeOnFail`.
 */
export const queueJobOptions = Object.fromEntries(
  Object.entries(QUEUE_DEFINITIONS).map(([key, definition]) => [
    key,
    { ...DEFAULT_JOB_OPTIONS, ...definition.jobOptions },
  ]),
) as Record<QueueKey, DefaultJobOptions>;

/**
 * Building the Queue handles is deferred until something actually touches
 * `queues`.
 *
 * A lazy Redis connection is not enough on its own here: BullMQ's Queue
 * constructor creates a RedisConnection which calls `waitUntilReady()` — so a
 * `new Queue(...)` evaluated at module scope dials Redis at import time no
 * matter how the connection was obtained. This module is imported (directly or
 * transitively) by MCP tools, admin routes, several processors and the cron
 * scheduler, so that made "import a module" mean "open a socket" across most
 * of server/.
 */
function createQueues(): Queues {
  const redis = getBullConnection();

  return Object.fromEntries(
    Object.entries(QUEUE_DEFINITIONS).map(([key, definition]) => [
      key,
      new Queue(definition.name, {
        connection: redis,
        defaultJobOptions: queueJobOptions[key as QueueKey],
      }),
    ]),
  ) as Queues;
}

type Queues = Record<QueueKey, Queue>;

let queueInstances: Queues | null = null;

function resolveQueues(): Queues {
  queueInstances ??= createQueues();
  return queueInstances;
}

/**
 * Deliberately a Proxy rather than a `getQueues()` function: fifteen call
 * sites and their test mocks depend on the `queues.someQueue.add(...)` shape,
 * and the admin MCP tool iterates it with `Object.entries(queues)`. The
 * enumeration traps are what make that iteration keep working — a `get`-only
 * Proxy over an empty target reports no keys and `Object.entries` silently
 * returns `[]`.
 */
export const queues: Queues = new Proxy({} as Queues, {
  get: (_target, property) => Reflect.get(resolveQueues(), property),
  has: (_target, property) => Reflect.has(resolveQueues(), property),
  ownKeys: () => Reflect.ownKeys(resolveQueues()),
  getOwnPropertyDescriptor: (_target, property) =>
    Reflect.getOwnPropertyDescriptor(resolveQueues(), property),
});

export const processorConfig = {
  gscBackfill: { concurrency: 1, name: "gsc-backfill-processor" },
  gscFreshnessProbe: {
    concurrency: 4,
    name: "gsc-freshness-probe-processor",
  },
  gscIncremental: { concurrency: 4, name: "gsc-incremental-processor" },
  gaBackfill: { concurrency: 1, name: "ga-backfill-processor" },
  gaIncremental: { concurrency: 2, name: "ga-incremental-processor" },
  bingSync: { concurrency: 2, name: "bing-sync-processor" },
  gscSiteHealth: { concurrency: 2, name: "gsc-site-health-processor" },
  pageStatusCheck: { concurrency: 4, name: "page-status-processor" },
  unassignedKeywordDerive: {
    concurrency: 1,
    name: "unassigned-keyword-derive-processor",
  },
  t2Derive: { concurrency: 4, name: "t2-derive-processor" },
  // One at a time: two jobs for the same property must not rebuild together.
  brandRollup: { concurrency: 1, name: "brand-rollup-processor" },
  onpageRollup: { concurrency: 1, name: "onpage-rollup-processor" },
  rankingSummary: { concurrency: 1, name: "ranking-summary-processor" },
  rankingAlerts: { concurrency: 1, name: "ranking-alerts-processor" },
  recommendations: { concurrency: 2, name: "recommendations-processor" },
  searchOpportunities: {
    concurrency: 2,
    name: "search-opportunities-processor",
  },
  cacheWarm: { concurrency: 4, name: "cache-warm-processor" },
};

interface JobWithId {
  data: unknown;
  id?: string;
  attemptsMade?: number;
}

function readNumericField(value: unknown, key: string) {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const field = record[key];
  return typeof field === "number" ? field : null;
}

function readStringField(value: unknown, key: string) {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const field = record[key];
  return typeof field === "string" ? field : null;
}

function buildAuditContext(queueName: string, job: JobWithId) {
  return {
    source: "queue" as const,
    taskName: queueName,
    queueName,
    jobId: job.id ?? null,
    triggeredBy: readStringField(job.data, "triggeredBy"),
    projectId: readNumericField(job.data, "projectId"),
    projectGscPropertyId: readNumericField(job.data, "projectGscPropertyId"),
    pageId: readNumericField(job.data, "pageId"),
    attempts:
      typeof job.attemptsMade === "number" ? job.attemptsMade + 1 : null,
  };
}

function normalizeSummary(result: unknown) {
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    return result ?? null;
  }

  return result;
}

/** Loaded on demand: the check needs the database, building a queue does not. */
async function targetDeleted(context: ReturnType<typeof buildAuditContext>) {
  if (
    context.projectId === null &&
    context.projectGscPropertyId === null &&
    context.pageId === null
  ) {
    return false;
  }
  try {
    const { isJobTargetDeleted } =
      await import("#server/services/observability/job-target");
    return await isJobTargetDeleted(context);
  } catch {
    // Unknown: report the processor's own error.
    return false;
  }
}

/**
 * Wrap processor with metrics recording, per-job correlation and error
 * reporting.
 *
 * All three are bound here rather than in the sixteen processors, for the same
 * reason `defaultJobOptions` lives here rather than at forty `.add()` call
 * sites: one place that cannot be forgotten beats sixteen that can. In
 * particular `bindJobLogger` runs before anything else in the try block, so
 * every line a processor emits — including the ones from a processor that
 * throws on its first statement — carries `queue`, `jobId` and `attempt`.
 */
function createMetricsWrapper(
  queueName: string,
  processor: (job: JobWithId) => Promise<unknown>,
) {
  return async (job: JobWithId) => {
    const startTime = Date.now();
    const auditContext = buildAuditContext(queueName, job);
    const log = bindJobLogger(job, { queue: queueName });

    try {
      // Record job start
      await recordWorkerStart(queueName);
      log.info("job started");
      await recordWorkerTaskEvent({
        ...auditContext,
        eventType: "started",
        status: "running",
      });

      // Execute processor
      const result = await processor(job);

      // Record completion
      const durationMs = Date.now() - startTime;
      await recordWorkerComplete(queueName, durationMs);
      log.info({ durationMs }, "job completed");
      await recordWorkerTaskEvent({
        ...auditContext,
        eventType: "completed",
        status: "success",
        durationMs,
        summary: normalizeSummary(result),
      });

      return result;
    } catch (error) {
      const durationMs = Date.now() - startTime;

      // The processor moved the job to the delayed set itself: it waits, it
      // did not fail, and no attempt is spent.
      if (error instanceof DelayedError) {
        log.info({ durationMs }, "job deferred");
        await recordWorkerTaskEvent({
          ...auditContext,
          eventType: "completed",
          status: "success",
          durationMs,
          summary: { deferred: true },
        });
        throw error;
      }

      // The project, property or page was deleted while the job was queued or
      // running: nothing left to do, and no retry can change that.
      if (await targetDeleted(auditContext)) {
        await recordWorkerComplete(queueName, durationMs);
        log.info({ durationMs }, "job skipped: its target was deleted");
        const result = { skipped: "target_deleted" };
        await recordWorkerTaskEvent({
          ...auditContext,
          // The rows are gone, so the event cannot point at them.
          projectId: null,
          projectGscPropertyId: null,
          pageId: null,
          eventType: "completed",
          status: "success",
          durationMs,
          summary: result,
        });
        return result;
      }

      // Record failure
      await recordWorkerFailure(queueName);
      log.error({ err: error, durationMs }, "job failed");
      // Reported on every attempt, not just the last: BullMQ's `attempts: 3`
      // means a job that fails permanently produces three events, and the
      // `attempt` tag is what distinguishes "flaky, retried, eventually fine"
      // from "broken three times running". Grouping is Sentry's problem.
      captureError(error, {
        jobId: job.id,
        tags: {
          queue: queueName,
          attempt: (job.attemptsMade ?? 0) + 1,
          projectId: auditContext.projectId ?? undefined,
        },
      });
      await recordWorkerTaskEvent({
        ...auditContext,
        eventType: "failed",
        status: "failure",
        durationMs,
        errorMessage: error instanceof Error ? error.message : String(error),
      });

      throw error;
    }
  };
}

export function createWorker<TJob = JobWithId>(
  queueName: string,
  processor: (job: TJob) => Promise<unknown>,
  concurrency: number = 1,
  options: { maxStalledCount?: number } = {},
) {
  const wrappedProcessor = createMetricsWrapper(
    queueName,
    processor as (job: JobWithId) => Promise<unknown>,
  );

  return new Worker(queueName, wrappedProcessor, {
    connection: getBullConnection(),
    concurrency,
    ...options,
  });
}
