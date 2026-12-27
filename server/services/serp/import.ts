import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as serpDayWithheldRepo from "#server/repositories/serp-day-withheld.repo";
import * as serpMeasurementRepo from "#server/repositories/serp-measurement.repo";
import * as serpTaskLogRepo from "#server/repositories/serp-task-log.repo";
import {
  DataForSeoSerpProvider,
  applyGotoResolutions,
  collectGotoUrls,
  getTaskStatus,
  hasGotoUrls,
  parseSerpPayload,
  parseVolumePayload,
  parseVolumeTaskRequest,
  taskEchoedTag,
} from "#server/workers/lib/serp/dataforseo";
import { recordWorkerTaskEvent } from "#server/services/observability/worker-task-audit";
import { adjustPostedSerpTaskCost } from "#server/services/provider/task-ledger";
import {
  announceMeasurement,
  buildMeasurementRow,
  classifyParsedPayload,
  planRetry,
  recordTaskFailure,
  resolveStartedAt,
} from "#server/services/serp/measurement";
import { shouldRecheckMiss } from "#server/services/serp/miss-recheck";
import { ownPositionRowsForRanking } from "#server/services/serp/own-positions";
import { isRankheldSerpTag } from "~~/shared/utils/serp-task-tag";
import { normalizeSerpKeyword } from "~~/shared/utils/serp-keyword-normalize";
import { isSerpPreviewTag } from "~~/shared/utils/serp-preview";
import {
  isShortList,
  summarizeSerpFeatures,
} from "~~/shared/utils/serp-measurement";
import { componentLogger } from "#server/infra/logger";
import { getSerpRawStorage } from "#server/infra/serp-raw-storage";

const log = componentLogger("serpImport");

/**
 * Split out of server/utils/serp-import.ts (server/utils db-import cleanup).
 * Queries moved verbatim into serp-ranking.repo.ts / serp-keyword.repo.ts /
 * serp-task-log.repo.ts / tracked-keyword.repo.ts — see each function's doc
 * comment for its origin. This file keeps the original logic and every
 * deliberately-preserved behaviour:
 *
 * - `importSerpResult` accepts only tasks Rankheld posted itself
 *   (`isRankheldOwnedTask`); the provider account is shared with other tools.
 * - The DataForSEO status guard in `importSerpResult` is exact: `20000`
 *   imports, anything else returns `{ ok: false, reason: "not-ready" }` and
 *   writes nothing.
 * - `importVolumeResult` has NO status guard — do not add one.
 */

const DATAFORSEO_SUCCESS_STATUS_CODE = 20000;
const DATAFORSEO_NO_RESULTS_STATUS_CODE = 40102;

/**
 * Persist the raw payload (resolved, if it carried goto links), reporting whether it landed.
 *
 * Best-effort on purpose. The raw copy exists so parsing logic can be re-run
 * later; the serp_rankings row is the thing callers actually asked for. A
 * rejection here used to propagate out of importSerpResult and fail the whole
 * import — meaning a full disk or a bad mount would cost us the ranking too.
 * Swallow it, say so in the log, and let the caller record `rawStorageKey:
 * null`, which is the same observable outcome the old missing-storage branch
 * produced.
 */
async function writeRawPayload(
  key: string,
  rawText: string,
  context: { serpKeywordId: number; providerTaskId: string | null },
): Promise<boolean> {
  try {
    await getSerpRawStorage().setItem(key, rawText);
    return true;
  } catch (error) {
    log.warn(
      { ...context, key, err: error },
      "serp raw payload storage failed; keeping the ranking row without it",
    );
    return false;
  }
}

/**
 * Swap Google goto links for their direct URLs. Items wrapped that way arrive
 * with `domain: google.com`, so own-domain matching would read them as "not
 * ranked". A converter error propagates: nothing is written, the task_log row
 * stays open and the reconcile sweep retries.
 */
export async function resolveGotoPayload(payload: unknown): Promise<unknown> {
  const startedAt = Date.now();
  const gotoUrls = collectGotoUrls(payload);
  const resolved = await new DataForSeoSerpProvider().resolveGotoUrls(gotoUrls);
  const { payload: resolvedPayload, unresolved } = applyGotoResolutions(
    payload,
    resolved,
  );
  const providerTaskId = parseSerpPayload(payload).providerTaskId;
  if (unresolved > 0) {
    log.warn(
      { providerTaskId, unresolved },
      "serp goto urls left unresolved; importing them as they are",
    );
  }
  // ponytail: an unresolved own-domain item reads as not ranked until the miss
  // recheck; falling back to the breadcrumb host is the upgrade.
  await recordWorkerTaskEvent({
    source: "api",
    eventType: "completed",
    taskName: "serp-goto-resolve",
    status: unresolved > 0 ? "failure" : "success",
    durationMs: Date.now() - startedAt,
    summary: {
      providerTaskId,
      gotoTotal: gotoUrls.length,
      resolved: gotoUrls.length - unresolved,
      unresolved,
      durationMs: Date.now() - startedAt,
    },
  });
  return resolvedPayload;
}

/**
 * Whether Rankheld posted this task: its tag has Rankheld form, or its task id
 * is in `serp_task_log`. The tag is tried first, so the normal path costs no
 * query. A lookup error propagates, so nothing is imported on doubt.
 */
export async function isRankheldOwnedTask(payload: unknown): Promise<boolean> {
  if (isRankheldSerpTag(taskEchoedTag(payload))) return true;
  const { providerTaskId } = parseSerpPayload(payload);
  if (providerTaskId === null) return false;
  return serpTaskLogRepo.existsByProviderTaskId(providerTaskId);
}

/**
 * Resolve the target serp_keywords unit for a parsed task.
 *
 * Primary: the reconciliation tag `${runCuid}:${serpKeywordId}` — every task
 * this system enqueues carries it, so this is a pure string parse, no DB hit.
 *
 * Fallback: when the tag is missing or malformed (a legacy task, or one posted
 * before the current tag scheme), attribute by the technical unit echoed in the
 * task's `data` — keyword × location × language × device, the unique
 * `serp_keywords` index. Deterministic (≤1 row by that index), so a real
 * completed scrape can still be imported by task id even with no usable tag.
 * Both callers check `isRankheldOwnedTask` first, so the fallback only serves
 * tasks admitted through `serp_task_log`; another tool's task for the same
 * keyword never reaches it.
 *
 * Returns null only when neither the tag nor a matching unit resolves — a
 * genuine orphan the caller reports as unresolved-tag.
 */
export async function resolveSerpKeywordId(
  parsed: ReturnType<typeof parseSerpPayload>,
): Promise<number | null> {
  const fromTag = Number(parsed.tag.split(":")[1]);
  if (Number.isFinite(fromTag)) return fromTag;

  const unit = parsed.unitKey;
  if (!unit) return null;

  const row = await serpKeywordRepo.findByUnit(
    unit.normalizedKeyword,
    unit.locationCode,
    unit.languageCode,
    unit.device,
  );

  return row?.id ?? null;
}

/**
 * Import one SERP task result — shared by the postback handler, the reconcile
 * sweep, and manual recovery, so every delivery path writes through the exact
 * same logic (raw storage, serp_rankings upsert, last_measured_at, audit
 * event, project fan-out) and marks the same serp_task_log row retrieved
 * regardless of which path delivered it.
 *
 * A result page preview task returns `preview-task` and a task Rankheld did not
 * post returns `foreign-task` before anything else happens: no write, no
 * provider call, no failure record.
 *
 * task_get / tasks_ready / postback all return HTTP 200 with a real task
 * object even for an in-queue or errored task. Without the status_code guard
 * below this would upsert an empty serp_rankings row over real data — so the
 * guard lives here, at the one boundary every caller flows through, rather
 * than in each caller.
 */
export async function importSerpResult(
  payload: unknown,
  rawText: string,
): Promise<
  | { ok: true; serpKeywordId: number }
  | { ok: false; reason: "foreign-task" }
  | { ok: false; reason: "preview-task" }
  | { ok: false; reason: "unresolved-tag" }
  | {
      ok: false;
      reason: "not-ready";
      statusCode: number;
      statusMessage: string;
    }
> {
  // A result page preview (RANKH-51) is not a measurement. It has its own tables
  // and its own importer (`importSerpPreviewResult`); this one writes nothing
  // for it, even if a later change logged a preview task id somewhere. The tag
  // can never pass `isRankheldSerpTag`, so this is the second lock on the door.
  if (isSerpPreviewTag(taskEchoedTag(payload))) {
    return { ok: false, reason: "preview-task" };
  }

  // Has to stay first among the writes: even the failure branch below writes.
  if (!(await isRankheldOwnedTask(payload))) {
    // No keyword field and no payload in the log.
    log.info(
      {
        providerTaskId: parseSerpPayload(payload).providerTaskId,
        tag: taskEchoedTag(payload),
      },
      "serp task was not posted by rankheld; ignoring it",
    );
    return { ok: false, reason: "foreign-task" };
  }

  const { statusCode, statusMessage } = getTaskStatus(payload);
  if (statusCode !== null && statusCode !== DATAFORSEO_SUCCESS_STATUS_CODE) {
    // Not an import, but not silent either: a terminal provider error is a
    // measurement outcome (`failed`), an in-flight code is not one yet.
    const failedUnit = await resolveSerpKeywordId(parseSerpPayload(payload));
    if (failedUnit !== null) {
      const failedParsed = parseSerpPayload(payload);
      await recordTaskFailure({
        serpKeywordId: failedUnit,
        providerTaskId: failedParsed.providerTaskId,
        depthRequested: failedParsed.depthRequested,
        statusCode,
        statusMessage,
      });
    }
    return { ok: false, reason: "not-ready", statusCode, statusMessage };
  }

  if (hasGotoUrls(payload)) {
    payload = await resolveGotoPayload(payload);
    // goto_url keeps the original link, so the resolved copy loses nothing
    rawText = JSON.stringify(payload);
  }

  const parsed = parseSerpPayload(payload);
  const serpKeywordId = await resolveSerpKeywordId(parsed);
  if (serpKeywordId === null) {
    // Neither the tag nor a matching unit resolved — acknowledge so DataForSEO
    // does not retry (postback path) and the reconcile sweep doesn't loop on it
    // forever.
    return { ok: false, reason: "unresolved-tag" };
  }

  // Prefer the crawl day off the payload so a recovered/late task lands on its
  // real date; fall back to today for a payload with no parseable datetime.
  const date = parsed.measuredDate ?? new Date().toISOString().slice(0, 10);

  // Keep the raw payload for reprocessing if parsing logic changes
  // later — the DB row only ever holds today's derived subset. providerTaskId
  // comes from the postback body, so it's untrusted input; strip anything
  // that isn't safe in a storage key before it's used as a path segment.
  const safeTaskId =
    parsed.providerTaskId?.replace(/[^A-Za-z0-9_-]/g, "") || "unknown";
  const rawStorageKey = `${serpKeywordId}/${date}/${safeTaskId}.json`;
  const rawStored = await writeRawPayload(rawStorageKey, rawText, {
    serpKeywordId,
    providerTaskId: parsed.providerTaskId,
  });

  const finishedAt = new Date();
  const startedAt = await resolveStartedAt(parsed.providerTaskId, finishedAt);
  const { classification, errorCode, errorMessage } =
    classifyParsedPayload(parsed);

  // An `empty` answer is suspicious, not a result: writing its empty item list
  // would read as "ranked nowhere" and overwrite a real earlier crawl of the
  // same day. Ranking row, measurement, retrieval mark and last_measured_at
  // go through one transaction otherwise.
  const ranking =
    classification.status === "empty"
      ? null
      : {
          serpKeywordId,
          date,
          items: parsed.items,
          features: parsed.features,
          featureItems: parsed.featureItems,
          aiOverviewSections: parsed.aiOverviewSections,
          resultCount: parsed.resultCount,
          seResultsCount: parsed.seResultsCount,
          checkUrl: parsed.checkUrl,
          itemTypes: parsed.itemTypes,
          spellCorrection: parsed.spellCorrection,
          refinementChips: parsed.refinementChips,
          // Rank-1 organic domain for this day; items is already rank-sorted.
          topDomain: parsed.items[0]?.domain ?? null,
          topDomainRank: parsed.items[0]?.rank ?? null,
          providerTaskId: parsed.providerTaskId,
          rawStorageKey: rawStored ? rawStorageKey : null,
        };

  const existing = await serpMeasurementRepo.findByUnitDate(
    serpKeywordId,
    date,
  );
  // Retry count = retries already scheduled for this unit and day; a
  // non-ok outcome may schedule the next one. An ok crawl that lost a
  // tracked rank gets exactly one recheck — only the night's first sample
  // (no retry yet) qualifies, so the recheck's own answer stands. A list that
  // only ended early buys nothing: no retry and no recheck (RANKH-115).
  const previousRetries = existing?.retryCount ?? 0;
  const retryCount =
    !isShortList(classification) &&
    (classification.status !== "ok" ||
      (previousRetries === 0 &&
        (await shouldRecheckMiss(
          serpKeywordId,
          date,
          parsed.items,
          classification.depthRequested,
        ))))
      ? await planRetry(serpKeywordId, previousRetries)
      : previousRetries;

  const measurement = buildMeasurementRow(
    classification,
    {
      serpKeywordId,
      date,
      providerTaskId: parsed.providerTaskId,
      startedAt,
      finishedAt,
      retryCount,
    },
    {
      errorCode,
      errorMessage,
      serpFeatures: summarizeSerpFeatures(parsed.features, parsed.items.length),
      restoredFromWeb: parsed.restoredFromWeb,
    },
  );

  // A project that was not charged for this task has its day withheld under the
  // posting day (`startedAt` is when the task was posted). A result stored under
  // another date (a late or recovered task) carries the same withheld days
  // along, before it can be read.
  const postingDay = startedAt.toISOString().slice(0, 10);
  if (postingDay !== date) {
    await serpDayWithheldRepo.copyToDate(serpKeywordId, postingDay, date);
  }

  // A retrieved result usually reports 0: the price was in the post answer.
  // Zero is "no cost reported", not a refund, so it must not overwrite the cost
  // recorded at post time or pull the ledger's actual cost down.
  const reportedCost =
    parsed.cost !== null && parsed.cost > 0 ? parsed.cost : null;

  try {
    if (ranking) {
      await serpMeasurementRepo.recordMeasuredResult({
        ranking,
        ownPositions: await ownPositionRowsForRanking(ranking),
        measurement,
        providerTaskId: parsed.providerTaskId,
        measuredAt: finishedAt,
        costUsd: reportedCost,
      });
    } else {
      await serpMeasurementRepo.recordFailedResult({
        measurement,
        providerTaskId: parsed.providerTaskId,
        costUsd: reportedCost,
      });
    }
  } catch (error) {
    // A unit can be deleted while its task is in flight (account deletion):
    // the raw copy written above would be left behind.
    if (rawStored && !(await serpKeywordRepo.findById(serpKeywordId))) {
      await getSerpRawStorage().removeItem(rawStorageKey);
    }
    throw error;
  }

  // A result that reports another cost than the post answer: the ledger's
  // actual cost follows it (once; a re-import finds nothing left to adjust).
  if (parsed.providerTaskId) {
    await adjustPostedSerpTaskCost(parsed.providerTaskId, reportedCost);
  }

  await announceMeasurement({
    row: measurement,
    cost: parsed.cost,
    resultCount: parsed.resultCount,
  });

  return { ok: true, serpKeywordId };
}

/**
 * Import a search-volume task result — shared by postback and reconcile.
 *
 * Accepts `20000` (OK) and `40102` (No Search Results). Any other non-null
 * DataForSEO status code (e.g. `40602` in-queue or `40501` invalid params)
 * fails early without writing.
 *
 * For `20000` and `40102`, every submitted keyword echoed in `task.data.keywords`
 * that Google Ads omitted from `task.result` is recorded as a monthly
 * `searchVolume: null` sentinel row so `selectPendingVolumeUnits` does not
 * re-enqueue and re-bill `$0.06` for it every morning.
 */
export async function importVolumeResult(payload: unknown): Promise<{
  rows: number;
  upserted: number;
  skipped: number;
  omitted: number;
  notReady?: { statusCode: number; statusMessage: string };
}> {
  const { statusCode, statusMessage } = getTaskStatus(payload);
  if (
    statusCode !== null &&
    statusCode !== DATAFORSEO_SUCCESS_STATUS_CODE &&
    statusCode !== DATAFORSEO_NO_RESULTS_STATUS_CODE
  ) {
    await recordWorkerTaskEvent({
      source: "api",
      eventType: "failed",
      taskName: "search-volume-fetch",
      status: "failure",
      errorMessage: `DataForSEO status ${statusCode}: ${statusMessage}`,
      summary: { statusCode, statusMessage },
    });
    return {
      rows: 0,
      upserted: 0,
      skipped: 0,
      omitted: 0,
      notReady: { statusCode, statusMessage },
    };
  }

  const now = new Date();
  const rows = parseVolumePayload(payload);
  const rowsByKey = new Map<string, serpKeywordRepo.UpsertSearchVolumeInput>();
  let skipped = 0;
  for (const row of rows) {
    if (row.locationCode === null || row.languageCode === null) {
      log.warn(
        { keyword: row.keyword },
        "volume row skipped: no location/language",
      );
      skipped += 1;
      continue;
    }
    const normalizedKeyword = normalizeSerpKeyword(row.keyword);
    if (!normalizedKeyword) {
      skipped += 1;
      continue;
    }
    const key = `${normalizedKeyword}|${row.locationCode}|${row.languageCode}`;
    rowsByKey.set(key, {
      normalizedKeyword,
      locationCode: row.locationCode,
      languageCode: row.languageCode,
      searchVolume: row.searchVolume,
      cpc: row.cpc,
      competitionIndex: row.competitionIndex,
      competition: row.competition,
      lowTopOfPageBid: row.lowTopOfPageBid,
      highTopOfPageBid: row.highTopOfPageBid,
      monthlySearches: row.monthlySearches,
      fetchedAt: now,
    });
  }

  let omitted = 0;
  if (
    statusCode === DATAFORSEO_SUCCESS_STATUS_CODE ||
    statusCode === DATAFORSEO_NO_RESULTS_STATUS_CODE
  ) {
    const request = parseVolumeTaskRequest(payload);
    if (request.locationCode !== null && request.languageCode !== null) {
      for (const normalizedKeyword of request.keywords) {
        const key = `${normalizedKeyword}|${request.locationCode}|${request.languageCode}`;
        // Returned rows win over omitted sentinels.
        if (rowsByKey.has(key)) continue;
        rowsByKey.set(key, {
          normalizedKeyword,
          locationCode: request.locationCode,
          languageCode: request.languageCode,
          searchVolume: null,
          cpc: null,
          competitionIndex: null,
          competition: null,
          lowTopOfPageBid: null,
          highTopOfPageBid: null,
          monthlySearches: null,
          fetchedAt: now,
        });
        omitted += 1;
      }
    }
  }

  const toUpsert = [...rowsByKey.values()];
  if (toUpsert.length > 0) {
    await serpKeywordRepo.upsertSearchVolumes(toUpsert);
  }
  const upserted = toUpsert.length;

  await recordWorkerTaskEvent({
    source: "api",
    eventType: "completed",
    taskName: "search-volume-fetch",
    // A payload whose every row was unusable is not a successful import.
    status: skipped > 0 && upserted === 0 ? "failure" : "success",
    summary: { rows: rows.length, upserted, skipped, omitted },
  });

  return { rows: rows.length, upserted, skipped, omitted };
}

const RECOVER_TASKS_CAP = 50;

/**
 * Recover specific SERP tasks by DataForSEO provider task ID — the fallback
 * of last resort for a task that's already fallen off both reconcile
 * sweeps (dropped from tasks_ready once DataForSEO attempted postback
 * delivery, and predates the serp_task_log table so has no log row). Such a
 * task is accepted only with a Rankheld-form tag; without one (and without a
 * log row) it reports `foreign-task`. Each id is imported independently via
 * importSerpResult; one failing id does not stop the rest. importSerpResult
 * itself rejects not-ready/errored tasks (status_code != 20000), so no
 * separate guard is needed here.
 */
export type RecoveredSerpTask = {
  taskId: string;
  ok: boolean;
  /**
   * The third outcome. "Not ready" is not a failure — the task exists and
   * DataForSEO will have it shortly — but it is not a recovery either, and it
   * used to be reported as a bare `ok: false` with an error string, so a
   * caller counting failures counted tasks that were merely still in flight
   * and a caller counting successes missed them. Neither number meant
   * anything.
   */
  notReady?: boolean;
  serpKeywordId?: number;
  error?: string;
};

export async function recoverSerpTasksByProviderId(
  taskIds: string[],
): Promise<RecoveredSerpTask[]> {
  const capped = [...new Set(taskIds)].slice(0, RECOVER_TASKS_CAP);
  const provider = new DataForSeoSerpProvider();
  const results: RecoveredSerpTask[] = [];

  for (const taskId of capped) {
    try {
      const payload = await provider.fetchSerpTaskResult(taskId);
      const result = await importSerpResult(payload, JSON.stringify(payload));
      if (result.ok) {
        results.push({
          taskId,
          ok: true,
          serpKeywordId: result.serpKeywordId,
        });
      } else if (result.reason === "not-ready") {
        results.push({
          taskId,
          ok: false,
          notReady: true,
          error:
            result.statusMessage ||
            `task not ready (status_code ${result.statusCode})`,
        });
      } else {
        results.push({ taskId, ok: false, error: result.reason });
      }
    } catch (error) {
      results.push({
        taskId,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return results;
}
