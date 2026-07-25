import { createId } from "@paralleldrive/cuid2";
import { and, eq, inArray, isNull } from "drizzle-orm";

import { db } from "#server/db";
import { serpKeywords, serpTaskLog } from "#server/db/schema.postgres";
import { isSerpKeywordDue } from "~~/shared/utils/serp-fetch-frequency";
import { DataForSeoSerpProvider } from "../lib/serp/dataforseo";
import type { SerpFetchInput } from "../lib/serp/provider";

type SerpEnqueueJob = {
  data?: {
    serpKeywordIds?: number[];
    triggeredBy?: string;
  };
};

// Default depth = 20 (spec): enough for own-rank tracking; 100 raises
// per-SERP cost ~10x (needed for deeper competitor visibility). Configurable
// via env so this can be raised without a code change.
const DEFAULT_DEPTH = Number(process.env.DATAFORSEO_SERP_DEPTH) || 20;
const BATCH_SIZE = 100;

/**
 * Dispatch DataForSEO standard tasks for the technical keyword units. Works on a
 * specific set (first measurement on add — always enqueued regardless of
 * frequency) or all active units due today per their fetch_frequency (daily
 * cron). The fetch unit is serp_keywords — one task per unit, fanned to every
 * project.
 */
export async function processSerpEnqueue(job: SerpEnqueueJob) {
  const ids = job.data?.serpKeywordIds;
  const explicitIds = Array.isArray(ids) && ids.length > 0;

  const allRows = explicitIds
    ? await db
        .select()
        .from(serpKeywords)
        .where(inArray(serpKeywords.id, ids))
    : await db
        .select()
        .from(serpKeywords)
        .where(eq(serpKeywords.active, true));

  const now = new Date();
  const rows = explicitIds
    ? allRows
    : allRows.filter((row) =>
        isSerpKeywordDue({
          fetchFrequency:
            row.fetchFrequency === "low" || row.fetchFrequency === "high"
              ? row.fetchFrequency
              : "medium",
          lastEnqueuedAt: row.lastEnqueuedAt,
          now,
        }),
      );

  if (rows.length === 0) return { enqueued: 0, skippedInFlight: 0 };

  // In-flight dedup: skip units that already have an open task (posted, not
  // yet retrieved, not abandoned). Without this a manual/first-measurement
  // enqueue colliding with the daily cron double-posts task_post for the same
  // unit and pays DataForSEO twice — the serp_task_log unique index only
  // dedups identical provider task ids, not two independent posts for one
  // unit. A genuinely stuck task is released for re-enqueue once the reconcile
  // sweep marks it abandoned (3-day give-up window), so no time bound is
  // needed here — presence of an open row is a clean "in flight" signal.
  const candidateIds = rows.map((row) => row.id);
  const openTasks = await db
    .select({ serpKeywordId: serpTaskLog.serpKeywordId })
    .from(serpTaskLog)
    .where(
      and(
        inArray(serpTaskLog.serpKeywordId, candidateIds),
        isNull(serpTaskLog.retrievedAt),
        isNull(serpTaskLog.abandonedAt),
      ),
    );
  const inFlightIds = new Set(openTasks.map((task) => task.serpKeywordId));
  const enqueueableRows = rows.filter((row) => !inFlightIds.has(row.id));
  const skippedInFlight = rows.length - enqueueableRows.length;

  if (enqueueableRows.length === 0) return { enqueued: 0, skippedInFlight };

  const runCuid = createId();
  const provider = new DataForSeoSerpProvider();

  const inputs: SerpFetchInput[] = enqueueableRows.map((row) => ({
    keyword: row.normalizedKeyword,
    locationCode: row.locationCode,
    languageCode: row.languageCode,
    device: row.device === "mobile" ? "mobile" : "desktop",
    depth: DEFAULT_DEPTH,
    tag: `${runCuid}:${row.id}`,
  }));

  let enqueued = 0;
  for (let i = 0; i < inputs.length; i += BATCH_SIZE) {
    const batch = inputs.slice(i, i + BATCH_SIZE);
    const results = await provider.enqueue(batch);

    const logRows = batch
      .map((input, index) => ({
        serpKeywordId: Number(input.tag.split(":")[1]),
        providerTaskId: results[index]?.providerTaskId ?? null,
      }))
      .filter(
        (row): row is { serpKeywordId: number; providerTaskId: string } =>
          row.providerTaskId !== null && Number.isFinite(row.serpKeywordId),
      );
    if (logRows.length > 0) {
      // A retried BullMQ job could re-enqueue the same provider task; the
      // unique index on provider_task_id would otherwise throw and abort
      // the whole job.
      await db.insert(serpTaskLog).values(logRows).onConflictDoNothing();
    }

    enqueued += batch.length;
  }

  await db
    .update(serpKeywords)
    .set({ lastEnqueuedAt: new Date() })
    .where(
      inArray(
        serpKeywords.id,
        enqueueableRows.map((r) => r.id),
      ),
    );

  return { enqueued, skippedInFlight };
}
