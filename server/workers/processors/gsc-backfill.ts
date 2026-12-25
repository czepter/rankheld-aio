import { DelayedError, UnrecoverableError } from "bullmq";
import {
  backfillRowWriter,
  isBackfillJobSuperseded,
  isFirstWindowSettled,
  loadCompletedUnassignedBackfillLevels,
  loadDoneWindows,
  loadLevelsWithFirstWindowDone,
  planOlderWindowFollowUps,
} from "#server/services/gsc/backfill-sync";
import type { BackfillWindow } from "#server/services/gsc/backfill-state";
import type { GscBackfillRange } from "#server/utils/gsc-backfill-windows";
import { GSC_BACKFILL_LEVELS } from "#server/utils/gsc-sync";
import { GSC_BACKFILL_DEFAULT_MONTHS } from "~~/shared/utils/gsc-backfill";
import {
  loadGscPropertyForSync,
  markGscPropertySynced,
  persistGscLevelRows,
} from "#server/services/gsc/incremental-sync";
import { parametersPerRowForLevel } from "#server/services/gsc/level-upsert";
import {
  GscClient,
  GscClientError,
  isGscReauthorizationRequiredError,
} from "../lib/gsc-client";
import { notifyGscAuthExpired } from "../lib/gsc-auth-expired-notification";
import { decryptToken } from "#server/utils/gsc-oauth";
import {
  publishProjectEvent,
  createProgressEvent,
  createGscBackfillCompleteEvent,
  createErrorEvent,
} from "#server/services/events/project-events";
import { getRedis } from "#server/infra/redis";
import type { GscLevel } from "~~/shared/types/gsc";
import { queues } from "../queues";
import { jobLogger } from "../lib/job-logger";
import { refreshProjectKeywordQueriesForProject } from "#server/services/gsc/keyword-queries-refresh";
import { enqueueBrandRollup } from "#server/services/gsc/brand-rollup-enqueue";

const POSTGRES_INSERT_PARAMETER_BUDGET = 60_000;
const PAGE_SIZE = 25_000;
/** Progress is estimated against this many rows per window. */
const EXPECTED_WINDOW_ROWS = 250_000;
/**
 * How often an older window looks whether the newest one is settled. As long as
 * the shortest quota wait: a property has up to 35 such jobs, and each look
 * writes audit events.
 */
const GATE_DELAY_MS = 15 * 60_000;
/** After this long an older window runs even if the newest is still open. */
const GATE_MAX_AGE_MS = 48 * 60 * 60_000;
/**
 * Waits after Google refused a request for quota reasons; the last one repeats
 * until the cap, about 28 hours in all, enough for a daily quota to reset.
 */
const QUOTA_DELAY_MINUTES = [15, 30, 60, 120, 240];
const MAX_QUOTA_DEFERRALS = 10;
const UNASSIGNED_BACKFILL_REQUIRED_LEVEL_PAIRS: Array<
  readonly [GscLevel, GscLevel]
> = [
  ["daily", "daily_query"],
  ["daily_country", "daily_query_country"],
  ["daily_page", "daily_query_page"],
];
const UNASSIGNED_BACKFILL_RELEVANT_LEVELS = new Set<GscLevel>(
  UNASSIGNED_BACKFILL_REQUIRED_LEVEL_PAIRS.flat(),
);

export function shouldQueueUnassignedKeywordDeriveForBackfill(args: {
  completedLevels: Iterable<GscLevel>;
  completedLevel: GscLevel;
}) {
  if (!UNASSIGNED_BACKFILL_RELEVANT_LEVELS.has(args.completedLevel)) {
    return false;
  }

  const completedLevels = new Set(args.completedLevels);
  completedLevels.add(args.completedLevel);

  return UNASSIGNED_BACKFILL_REQUIRED_LEVEL_PAIRS.every(([total, query]) => {
    return completedLevels.has(total) && completedLevels.has(query);
  });
}

export function chunkRowsForInsert<T>(
  rows: T[],
  parametersPerRow: number,
): T[][] {
  if (parametersPerRow < 1) {
    throw new Error("parametersPerRow must be greater than 0");
  }

  const maxRowsPerInsert = Math.max(
    1,
    Math.floor(POSTGRES_INSERT_PARAMETER_BUDGET / parametersPerRow),
  );
  const chunks: T[][] = [];

  for (let index = 0; index < rows.length; index += maxRowsPerInsert) {
    chunks.push(rows.slice(index, index + maxRowsPerInsert));
  }

  return chunks;
}

type GscBackfillJob = {
  data: {
    projectGscPropertyId: number;
    level: GscLevel;
    projectId: number;
    /** Both absent on jobs queued before the import ran in windows. */
    syncJobId?: number;
    window?: BackfillWindow;
    quotaDeferrals?: number;
  };
  token?: string;
  opts?: { attempts?: number };
  attemptsMade?: number;
  timestamp?: number;
  updateProgress(progress: number): Promise<void>;
  updateData(data: GscBackfillJob["data"]): Promise<void>;
  moveToDelayed(timestamp: number, token?: string): Promise<void>;
};

type RowWriter = ReturnType<typeof backfillRowWriter>;

type JobContext = {
  job: GscBackfillJob;
  row: RowWriter;
  log: ReturnType<typeof jobLogger>;
  /** Set once the window's rows are stored and recorded. */
  imported: boolean;
};

export async function updateJobProgress(
  job: Pick<GscBackfillJob, "updateProgress">,
  progress: number,
) {
  await job.updateProgress(progress);
}

/**
 * The older windows of a property wait until the newest one of all seven levels
 * is settled: priorities alone do not ensure it, because a deferred or
 * retried first window sits in the delayed set.
 */
async function waitForFirstWindow(job: GscBackfillJob) {
  const { window, projectGscPropertyId } = job.data;
  if (!window || window.index === 0) return;
  if (Date.now() - (job.timestamp ?? Date.now()) > GATE_MAX_AGE_MS) return;
  if (await isFirstWindowSettled(projectGscPropertyId)) return;

  await job.moveToDelayed(Date.now() + GATE_DELAY_MS, job.token);
  throw new DelayedError();
}

/** The days this job asks Google for. */
function rangeOfJob(
  window: BackfillWindow | undefined,
  backfillMonths: number,
): GscBackfillRange {
  const today = new Date().toISOString().slice(0, 10);
  if (window) {
    const { startDate, endDate } = window;
    // The newest window also takes the days that passed while it waited.
    return {
      startDate,
      endDate: window.index === 0 && today > endDate ? today : endDate,
    };
  }
  const startDate = new Date();
  startDate.setMonth(startDate.getMonth() - backfillMonths);
  return { startDate: startDate.toISOString().slice(0, 10), endDate: today };
}

async function loadProperty(projectGscPropertyId: number) {
  const property = await loadGscPropertyForSync(projectGscPropertyId);

  if (!property) throw new Error(`Property ${projectGscPropertyId} not found`);
  if (!property.gscConnection)
    throw new Error(`No GSC connection for property ${projectGscPropertyId}`);

  return { property, connection: property.gscConnection };
}

/**
 * Pages through one range and stores every page as it arrives. A retry starts
 * again at row 0 on purpose: Google's row order is not stable between
 * requests, so resuming at an offset could skip rows, and the upserts make the
 * repetition harmless.
 */
async function fetchRange(
  { job, row, log }: JobContext,
  { property, connection }: Awaited<ReturnType<typeof loadProperty>>,
  range: GscBackfillRange,
) {
  const { level, projectId, projectGscPropertyId } = job.data;
  const client = new GscClient(
    await decryptToken(connection.accessTokenEncrypted),
    await decryptToken(connection.refreshTokenEncrypted),
    getRedis(),
    connection.googleAccountEmail,
  );

  let allRows = 0;
  let pageCount = 0;
  const startTime = Date.now();

  while (true) {
    const rows = await client.query(
      property.propertyUrl,
      level,
      range.startDate,
      range.endDate,
      allRows,
      property.id,
    );
    if (rows.length === 0) break;

    // Upsert into appropriate hypertable
    for (const rowChunk of chunkRowsForInsert(
      rows,
      parametersPerRowForLevel(level),
    )) {
      await persistGscLevelRows(level, property.id, rowChunk);
    }

    allRows += rows.length;
    pageCount += 1;

    // Emit progress event every 10 batches
    if (pageCount % 10 === 0) {
      const elapsedSeconds = (Date.now() - startTime) / 1000;
      const rowsPerSecond = allRows / elapsedSeconds;
      const remainingRows = Math.max(0, EXPECTED_WINDOW_ROWS - allRows);
      const etaSeconds =
        remainingRows > 0 ? Math.ceil(remainingRows / rowsPerSecond) : 0;
      const percentComplete = await row.progress(
        Math.min(allRows / EXPECTED_WINDOW_ROWS, 1),
      );

      await publishProjectEvent(
        projectId,
        createProgressEvent(
          `gsc-backfill ${level}`,
          percentComplete,
          etaSeconds,
          level,
        ),
        { projectGscPropertyId, persist: false },
      );
      log.debug(
        { percentComplete, etaSeconds, rows: allRows },
        "backfill progress",
      );
    }

    await updateJobProgress(job, Math.min(allRows / EXPECTED_WINDOW_ROWS, 100));

    if (rows.length < PAGE_SIZE) break;
  }

  return { rows: allRows, pages: pageCount };
}

async function importWindow(
  context: JobContext,
  source: Awaited<ReturnType<typeof loadProperty>>,
  range: GscBackfillRange,
) {
  const { job, row, log } = context;
  const { level, projectId, projectGscPropertyId, window } = job.data;

  log.info(range, "starting backfill window");
  await publishProjectEvent(
    projectId,
    createProgressEvent(`gsc-backfill ${level}`, 0, 0, level),
    { projectGscPropertyId, persist: false },
  );

  const { rows, pages } = await fetchRange(context, source, range);
  log.info({ rows, pages }, "backfill window imported");

  // Only the newest window says anything about how current the data is.
  if (!window || window.index === 0) {
    await markGscPropertySynced(projectGscPropertyId, new Date());
  }
  const { levelRows } = await row.completed(rows);
  context.imported = true;

  if (levelRows !== null) {
    await publishProjectEvent(
      projectId,
      createGscBackfillCompleteEvent(pages, levelRows, level),
      { projectGscPropertyId },
    );
  }
}

/** What the newest window (or a job without windows) starts downstream. */
async function runFirstWindowFollowUps(
  job: GscBackfillJob,
  range: GscBackfillRange,
) {
  const { level, projectId, projectGscPropertyId, window } = job.data;

  if (
    level === "daily_query" ||
    level === "daily_query_page" ||
    level === "daily_query_country"
  ) {
    await refreshProjectKeywordQueriesForProject(projectId);
    // Brand / non-brand chart rollup: a full build when none exists yet,
    // otherwise the days this level just wrote. The query x page level does
    // not feed it.
    if (level !== "daily_query_page") {
      await enqueueBrandRollup({
        projectId,
        projectGscPropertyId,
        ...range,
        triggeredBy: "gsc-backfill",
      });
    }
  }

  const completedLevels = window
    ? await loadLevelsWithFirstWindowDone(projectGscPropertyId)
    : await loadCompletedUnassignedBackfillLevels(
        projectGscPropertyId,
        Array.from(UNASSIGNED_BACKFILL_RELEVANT_LEVELS),
      );
  if (
    shouldQueueUnassignedKeywordDeriveForBackfill({
      completedLevels,
      completedLevel: level,
    })
  ) {
    await queueUnassignedDerive(job, range);
  }

  // Kick off page discovery once page-level data exists after initial backfill.
  if (level === "daily_page") {
    await queues.pageDiscovery.add(
      `page-discovery-on-backfill-${projectGscPropertyId}`,
      {
        projectGscPropertyId,
        discoverySources: ["gsc", "sitemap"],
        triggeredBy: "gsc-backfill",
      },
    );
  }
}

async function queueUnassignedDerive(
  job: GscBackfillJob,
  range: GscBackfillRange,
) {
  const { projectId, projectGscPropertyId } = job.data;
  await queues.unassignedKeywordDerive.add(
    `unassigned-keyword-derive-backfill-${projectGscPropertyId}`,
    {
      projectId,
      projectGscPropertyId,
      ...range,
      triggeredBy: "gsc-backfill",
    },
  );
}

/**
 * Once, when the whole run is settled: what the older windows feed. Page
 * discovery is not repeated, the nightly run links all stored pages.
 */
async function runOlderWindowFollowUps(job: GscBackfillJob) {
  const { projectId, projectGscPropertyId, window } = job.data;
  if (!window || window.count < 2) return;

  const plan = await planOlderWindowFollowUps(
    projectGscPropertyId,
    Array.from(UNASSIGNED_BACKFILL_RELEVANT_LEVELS),
  );
  if (!plan) return;

  await refreshProjectKeywordQueriesForProject(projectId);
  await enqueueBrandRollup({
    projectId,
    projectGscPropertyId,
    ...plan.brandRange,
    triggeredBy: "gsc-backfill",
  });
  for (const range of plan.deriveRanges) {
    await queueUnassignedDerive(job, range);
  }
}

/**
 * Google refused for quota reasons: the job waits without spending an attempt.
 * Returns only once the deferrals are used up.
 */
async function deferForQuota(
  { job, row, log }: JobContext,
  error: GscClientError,
) {
  const deferrals = job.data.quotaDeferrals ?? 0;
  if (deferrals >= MAX_QUOTA_DEFERRALS) {
    // A manual retry of the failed job starts counting again.
    await job.updateData({ ...job.data, quotaDeferrals: 0 });
    return;
  }

  const minutes =
    QUOTA_DELAY_MINUTES[Math.min(deferrals, QUOTA_DELAY_MINUTES.length - 1)]!;
  log.warn(
    { err: error, code: error.code, deferrals: deferrals + 1, minutes },
    "GSC quota reached, backfill deferred",
  );
  // Not a stored error event: setup progress reads one as "needs attention".
  await row.deferred(error.message);
  await job.updateData({ ...job.data, quotaDeferrals: deferrals + 1 });
  await job.moveToDelayed(Date.now() + minutes * 60_000, job.token);
  throw new DelayedError();
}

/** Records a final failure; one log line per level and cause. */
async function reportFailure(
  { job, row }: JobContext,
  stored: string,
  event: string,
) {
  const { projectId, projectGscPropertyId } = job.data;
  const { alreadyReported } = await row.failed(stored);
  if (!alreadyReported) {
    await publishProjectEvent(projectId, createErrorEvent(event), {
      projectGscPropertyId,
    });
  }
}

/** Decides what a failed attempt means. Always throws. */
async function handleFailure(
  context: JobContext,
  error: unknown,
): Promise<never> {
  const { job, row, log } = context;
  const { projectId, projectGscPropertyId } = job.data;
  const err = error as { message?: string };
  const code = error instanceof GscClientError ? error.code : null;
  const message = err?.message || "Unknown error";

  if (context.imported) {
    // The data is stored; only what follows from it is repeated.
    log.error({ err: error }, "backfill follow-up failed");
    throw error;
  }
  log.error({ err: error, code }, "backfill failed");

  let thrown: unknown = error;
  if (isGscReauthorizationRequiredError(error)) {
    const stopped = `${message} Backfill stopped until the connection is refreshed.`;
    await reportFailure(context, stopped, stopped);
    await notifyGscAuthExpired({
      projectId,
      projectGscPropertyId,
      trigger: "gsc-backfill",
    });
    thrown = new UnrecoverableError(stopped);
  } else if (code === "ACCESS_DENIED") {
    await reportFailure(context, message, `GSC error (${code}): ${message}`);
    thrown = new UnrecoverableError(message);
  } else if (code === "RATE_LIMIT" || code === "QUOTA_ERROR") {
    await deferForQuota(context, error as GscClientError);
    await reportFailure(
      context,
      message,
      code === "RATE_LIMIT"
        ? `GSC rate limit exceeded: ${message}. Backfill paused.`
        : `GSC error (${code}): ${message}`,
    );
    thrown = new UnrecoverableError(message);
  } else if ((job.attemptsMade ?? 0) + 1 < (job.opts?.attempts ?? 1)) {
    await row.retrying(message);
    throw error;
  } else {
    await reportFailure(
      context,
      message,
      code ? `GSC error (${code}): ${message}` : `Backfill failed: ${message}`,
    );
  }

  // This may have been the last open window of the run.
  try {
    await runOlderWindowFollowUps(job);
  } catch (followUpError) {
    log.error({ err: followUpError }, "backfill follow-up failed");
  }
  throw thrown;
}

export async function processGscBackfill(job: GscBackfillJob) {
  const { projectGscPropertyId, level, projectId, syncJobId, window } =
    job.data;
  const log = jobLogger(job).child({
    projectGscPropertyId,
    projectId,
    level,
    window: window?.index,
  });

  if (!GSC_BACKFILL_LEVELS.includes(level)) {
    throw new Error(`Unsupported GSC level: ${level}`);
  }
  if (await isBackfillJobSuperseded(projectGscPropertyId, level, syncJobId)) {
    log.info("a newer backfill replaced this job");
    return { success: true, skipped: "superseded" };
  }
  await waitForFirstWindow(job);

  const context: JobContext = {
    job,
    log,
    row: backfillRowWriter({ projectGscPropertyId, level, syncJobId, window }),
    imported: false,
  };

  try {
    // A window that is stored already only repeats its follow-ups.
    context.imported =
      window !== undefined &&
      syncJobId !== undefined &&
      (await loadDoneWindows(syncJobId)).includes(window.index);
    if (!context.imported) await context.row.started();

    const source = await loadProperty(projectGscPropertyId);
    const range = rangeOfJob(
      window,
      source.property.backfillMonths || GSC_BACKFILL_DEFAULT_MONTHS,
    );
    if (!context.imported) await importWindow(context, source, range);
    if (!window || window.index === 0) {
      await runFirstWindowFollowUps(job, range);
    }
  } catch (error) {
    // A job without windows keeps failing as a whole, follow-ups included.
    if (!window) context.imported = false;
    return handleFailure(context, error);
  }

  await runOlderWindowFollowUps(job);
  return { success: true };
}
