import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import type { RankingPayloadExtras } from "#server/repositories/serp-ranking.repo";
import {
  DataForSeoSerpProvider,
  getTaskStatus,
  hasGotoUrls,
  parseSerpPayload,
} from "#server/workers/lib/serp/dataforseo";
import {
  isRankheldOwnedTask,
  resolveGotoPayload,
  resolveSerpKeywordId,
} from "#server/services/serp/import";
import { getSerpRawStorage } from "#server/infra/serp-raw-storage";
import { componentLogger } from "#server/infra/logger";

const log = componentLogger("serpReprocess");

export type ReprocessOutcome =
  { ok: true } | { ok: false; reason: "raw-missing" | "parse-error" };

function payloadExtras(
  serpKeywordId: number,
  date: string,
  parsed: ReturnType<typeof parseSerpPayload>,
): RankingPayloadExtras {
  return {
    serpKeywordId,
    date,
    items: parsed.items,
    features: parsed.features,
    featureItems: parsed.featureItems,
    resultCount: parsed.resultCount,
    seResultsCount: parsed.seResultsCount,
    checkUrl: parsed.checkUrl,
    itemTypes: parsed.itemTypes,
    spellCorrection: parsed.spellCorrection,
    refinementChips: parsed.refinementChips,
    topDomain: parsed.items[0]?.domain ?? null,
    topDomainRank: parsed.items[0]?.rank ?? null,
  };
}

/**
 * Backfill: re-parse one already-stored raw DataForSEO payload and update
 * that `serp_rankings` row's derived columns with the current parser's
 * output (see server/workers/lib/serp/dataforseo.ts parseSerpPayload).
 *
 * Uses `updateRankingPayloadExtras`, not `upsertRanking` — this must not
 * touch `fetchedAt`/`providerTaskId`/`rawStorageKey`, which `upsertRanking`
 * always rewrites on every call. Doing so here would corrupt `measuredAt`
 * (SerpSnapshot reads `fetchedAt` as "when was this actually measured") on
 * every historical row the backfill touches.
 *
 * Driven by scripts/serp-reprocess-raw.ts, a one-time maintenance pass —
 * not a live product flow, so this is a plain function, not a queue job.
 */
export async function reprocessStoredRawPayload(row: {
  serpKeywordId: number;
  date: string;
  rawStorageKey: string;
}): Promise<ReprocessOutcome> {
  const raw = await getSerpRawStorage().getItem(row.rawStorageKey);
  if (raw === null || raw === undefined || raw === "") {
    log.warn(
      {
        serpKeywordId: row.serpKeywordId,
        date: row.date,
        key: row.rawStorageKey,
      },
      "reprocess: raw payload missing from storage",
    );
    return { ok: false, reason: "raw-missing" };
  }

  // unstorage's fs driver returns the raw string as written; some drivers /
  // future backends may already hand back a parsed value for a `.json` key —
  // tolerate either rather than assuming one.
  let payload: unknown;
  try {
    payload = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch (error) {
    log.warn(
      {
        serpKeywordId: row.serpKeywordId,
        date: row.date,
        key: row.rawStorageKey,
        err: error,
      },
      "reprocess: stored raw payload is not valid JSON",
    );
    return { ok: false, reason: "parse-error" };
  }

  await serpRankingRepo.updateRankingPayloadExtras(
    payloadExtras(row.serpKeywordId, row.date, parseSerpPayload(payload)),
  );

  return { ok: true };
}

const REPAIR_GOTO_CAP = 50;

export type RepairedGotoRanking = {
  taskId: string;
  ok: boolean;
  serpKeywordId?: number;
  date?: string;
  reason?:
    | "foreign-task"
    | "not-ready"
    | "no-goto"
    | "unresolved"
    | "unresolved-tag"
    | "no-date"
    | "row-missing"
    | "superseded";
  error?: string;
  /** Whether the stored raw copy now holds the resolved payload. */
  rawUpdated?: boolean;
};

/**
 * One-off repair for `serp_rankings` rows stored while organic items still
 * carried Google goto links (`domain: google.com`): re-fetch the task from
 * DataForSEO (task_get keeps results for ~30 days), resolve the links and
 * rewrite the derived columns.
 *
 * Not `recoverSerpTasksByProviderId`: that runs `importSerpResult`, which
 * rewrites `fetchedAt`, `last_measured_at` and the measurement row, announces
 * events and can schedule a paid retry crawl. Like `reprocessStoredRawPayload`
 * this only calls `updateRankingPayloadExtras`, and it refuses a row whose
 * `providerTaskId` is another task (a later crawl owns it). Nothing is written
 * unless every goto link resolved, so no row is left half-repaired.
 *
 * A task Rankheld did not post reports `foreign-task`, even when a row
 * imported from it still exists.
 *
 * The raw copy is overwritten with the resolved payload, otherwise
 * scripts/serp-reprocess-raw.ts would re-parse the goto payload and undo the
 * repair. That write is best-effort: the row is already correct.
 */
export async function repairGotoRankingsByProviderId(
  taskIds: string[],
): Promise<RepairedGotoRanking[]> {
  const capped = [...new Set(taskIds)].slice(0, REPAIR_GOTO_CAP);
  const provider = new DataForSeoSerpProvider();
  const results: RepairedGotoRanking[] = [];

  for (const taskId of capped) {
    try {
      results.push(await repairGotoRanking(provider, taskId));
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

async function repairGotoRanking(
  provider: DataForSeoSerpProvider,
  taskId: string,
): Promise<RepairedGotoRanking> {
  const fail = (
    reason: NonNullable<RepairedGotoRanking["reason"]>,
    error?: string,
  ): RepairedGotoRanking => ({
    taskId,
    ok: false,
    reason,
    ...(error ? { error } : {}),
  });

  const payload = await provider.fetchSerpTaskResult(taskId);
  if (!(await isRankheldOwnedTask(payload))) return fail("foreign-task");
  const { statusCode, statusMessage } = getTaskStatus(payload);
  if (statusCode !== null && statusCode !== 20000) {
    return fail(
      "not-ready",
      statusMessage || `task not ready (status_code ${statusCode})`,
    );
  }
  if (!hasGotoUrls(payload)) return fail("no-goto");

  const resolved = await resolveGotoPayload(payload);
  if (hasGotoUrls(resolved)) return fail("unresolved");

  const parsed = parseSerpPayload(resolved);
  const serpKeywordId = await resolveSerpKeywordId(parsed);
  if (serpKeywordId === null) return fail("unresolved-tag");
  // No fallback to today: the repair targets the crawl day, not the day it runs.
  if (parsed.measuredDate === null) return fail("no-date");
  const date = parsed.measuredDate;

  const row = await serpRankingRepo.findProviderRefs(serpKeywordId, date);
  if (row === null) return fail("row-missing");
  if (row.providerTaskId !== taskId) return fail("superseded");

  await serpRankingRepo.updateRankingPayloadExtras(
    payloadExtras(serpKeywordId, date, parsed),
  );

  const result: RepairedGotoRanking = { taskId, ok: true, serpKeywordId, date };
  if (row.rawStorageKey) {
    try {
      await getSerpRawStorage().setItem(
        row.rawStorageKey,
        JSON.stringify(resolved),
      );
      result.rawUpdated = true;
    } catch (error) {
      log.warn(
        { serpKeywordId, date, key: row.rawStorageKey, err: error },
        "goto repair: row updated but raw copy could not be rewritten",
      );
      result.rawUpdated = false;
    }
  }
  return result;
}
