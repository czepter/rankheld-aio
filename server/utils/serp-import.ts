import { and, eq } from "drizzle-orm";

import { db } from "#server/db";
import {
  keywordSearchVolume,
  serpKeywords,
  serpRankings,
  serpTaskLog,
  trackedKeywords,
} from "#server/db/schema.postgres";
import {
  DataForSeoSerpProvider,
  getTaskStatus,
  parseSerpPayload,
  parseVolumePayload,
} from "#server/workers/lib/serp/dataforseo";
import {
  createSerpMeasurementCompleteEvent,
  publishProjectEvent,
} from "#server/utils/events";
import { recordWorkerTaskEvent } from "#server/utils/worker-task-audit";

const DATAFORSEO_SUCCESS_STATUS_CODE = 20000;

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
 *
 * Returns null only when neither the tag nor a matching unit resolves — a
 * genuine orphan the caller reports as unresolved-tag.
 */
async function resolveSerpKeywordId(
  parsed: ReturnType<typeof parseSerpPayload>,
): Promise<number | null> {
  const fromTag = Number(parsed.tag.split(":")[1]);
  if (Number.isFinite(fromTag)) return fromTag;

  const unit = parsed.unitKey;
  if (!unit) return null;

  const [row] = await db
    .select({ id: serpKeywords.id })
    .from(serpKeywords)
    .where(
      and(
        eq(serpKeywords.normalizedKeyword, unit.normalizedKeyword),
        eq(serpKeywords.locationCode, unit.locationCode),
        eq(serpKeywords.languageCode, unit.languageCode),
        eq(serpKeywords.device, unit.device),
      ),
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
  | { ok: false; reason: "unresolved-tag" }
  | {
      ok: false;
      reason: "not-ready";
      statusCode: number;
      statusMessage: string;
    }
> {
  const { statusCode, statusMessage } = getTaskStatus(payload);
  if (statusCode !== null && statusCode !== DATAFORSEO_SUCCESS_STATUS_CODE) {
    return { ok: false, reason: "not-ready", statusCode, statusMessage };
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

  // Keep the untouched payload for reprocessing if parsing logic changes
  // later — the DB row only ever holds today's derived subset. providerTaskId
  // comes from the postback body, so it's untrusted input; strip anything
  // that isn't safe in a storage key before it's used as a path segment.
  const safeTaskId =
    parsed.providerTaskId?.replace(/[^A-Za-z0-9_-]/g, "") || "unknown";
  const rawStorageKey = `${serpKeywordId}/${date}/${safeTaskId}.json`;
  await useStorage("serpRaw").setItem(rawStorageKey, rawText);

  await db
    .insert(serpRankings)
    .values({
      serpKeywordId,
      date,
      items: parsed.items,
      features: parsed.features,
      resultCount: parsed.resultCount,
      providerTaskId: parsed.providerTaskId,
      rawStorageKey,
    })
    .onConflictDoUpdate({
      target: [serpRankings.serpKeywordId, serpRankings.date],
      set: {
        items: parsed.items,
        features: parsed.features,
        resultCount: parsed.resultCount,
        providerTaskId: parsed.providerTaskId,
        rawStorageKey,
        fetchedAt: new Date(),
      },
    });

  await db
    .update(serpKeywords)
    .set({ lastMeasuredAt: new Date() })
    .where(eq(serpKeywords.id, serpKeywordId));

  if (parsed.providerTaskId) {
    await db
      .update(serpTaskLog)
      .set({ retrievedAt: new Date() })
      .where(eq(serpTaskLog.providerTaskId, parsed.providerTaskId));
  }

  await recordWorkerTaskEvent({
    source: "api",
    eventType: "completed",
    taskName: "serp-fetch",
    status: "success",
    summary: {
      serpKeywordId,
      cost: parsed.cost,
      resultCount: parsed.resultCount,
      providerTaskId: parsed.providerTaskId,
    },
  });

  const trackingProjects = await db
    .select({ projectId: trackedKeywords.projectId })
    .from(trackedKeywords)
    .where(eq(trackedKeywords.serpKeywordId, serpKeywordId));

  await Promise.all(
    trackingProjects.map((row) =>
      publishProjectEvent(
        row.projectId,
        createSerpMeasurementCompleteEvent(serpKeywordId, date),
      ),
    ),
  );

  return { ok: true, serpKeywordId };
}

/** Import a search-volume task result — shared by postback and reconcile. */
export async function importVolumeResult(
  payload: unknown,
): Promise<{ rows: number; upserted: number }> {
  const rows = parseVolumePayload(payload);
  let upserted = 0;
  for (const row of rows) {
    if (row.locationCode === null || row.languageCode === null) {
      console.warn(
        `[serp] Volume row skipped — missing location/language for keyword "${row.keyword}"`,
      );
      continue;
    }
    await db
      .insert(keywordSearchVolume)
      .values({
        normalizedKeyword: row.keyword,
        locationCode: row.locationCode,
        languageCode: row.languageCode,
        searchVolume: row.searchVolume,
        cpc: row.cpc,
        competitionIndex: row.competitionIndex,
        monthlySearches: row.monthlySearches,
        fetchedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [
          keywordSearchVolume.normalizedKeyword,
          keywordSearchVolume.locationCode,
          keywordSearchVolume.languageCode,
        ],
        set: {
          searchVolume: row.searchVolume,
          cpc: row.cpc,
          competitionIndex: row.competitionIndex,
          monthlySearches: row.monthlySearches,
          fetchedAt: new Date(),
        },
      });
    upserted += 1;
  }

  await recordWorkerTaskEvent({
    source: "api",
    eventType: "completed",
    taskName: "search-volume-fetch",
    status: "success",
    summary: { rows: rows.length, upserted },
  });

  return { rows: rows.length, upserted };
}

const RECOVER_TASKS_CAP = 50;

/**
 * Recover specific SERP tasks by DataForSEO provider task ID — the fallback
 * of last resort for a task that's already fallen off both reconcile
 * sweeps (dropped from tasks_ready once DataForSEO attempted postback
 * delivery, and predates the serp_task_log table so has no log row). Each
 * id is imported independently via importSerpResult; one failing id does
 * not stop the rest. importSerpResult itself rejects not-ready/errored
 * tasks (status_code != 20000), so no separate guard is needed here.
 */
export async function recoverSerpTasksByProviderId(
  taskIds: string[],
): Promise<
  { taskId: string; ok: boolean; serpKeywordId?: number; error?: string }[]
> {
  const capped = [...new Set(taskIds)].slice(0, RECOVER_TASKS_CAP);
  const provider = new DataForSeoSerpProvider();
  const results: {
    taskId: string;
    ok: boolean;
    serpKeywordId?: number;
    error?: string;
  }[] = [];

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
