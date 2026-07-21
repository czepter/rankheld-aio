import { and, count, desc, eq, gte } from "drizzle-orm";

import { db, schema } from "~~/server/db";
import { serpKeywords, trackedKeywords } from "~~/server/db/schema.postgres";

export type SpendRow = { date: string; cost: number };

export type DataForSeoSpendSummary = {
  today: number;
  month: number;
  trend: SpendRow[];
};

/** Pure: groups/sums already-fetched cost rows by day. `nowDate` = "YYYY-MM-DD". */
export function summarizeDataForSeoSpend(
  rows: readonly { date: string; cost: number }[],
  nowDate: string,
): DataForSeoSpendSummary {
  const monthPrefix = nowDate.slice(0, 7); // "YYYY-MM"
  const byDate = new Map<string, number>();
  for (const row of rows) {
    byDate.set(row.date, (byDate.get(row.date) ?? 0) + row.cost);
  }

  const trend: SpendRow[] = [...byDate.entries()]
    .map(([date, cost]) => ({ date, cost }))
    .sort((a, b) => a.date.localeCompare(b.date));

  const today = byDate.get(nowDate) ?? 0;
  const month = trend
    .filter((r) => r.date.startsWith(monthPrefix))
    .reduce((sum, r) => sum + r.cost, 0);

  return { today, month, trend };
}

/**
 * Reads the last 90 days of serp-fetch cost events and aggregates them.
 * `worker_task_events.createdAt` is the fetch timestamp; `summary.cost` is the
 * per-task USD charge (Task 1/2). Rows without a numeric cost are skipped.
 */
export async function getDataForSeoSpendSummary(): Promise<DataForSeoSpendSummary> {
  const since = new Date();
  since.setUTCDate(since.getUTCDate() - 90);

  const rows = await db
    .select({
      createdAt: schema.workerTaskEvents.createdAt,
      summary: schema.workerTaskEvents.summary,
    })
    .from(schema.workerTaskEvents)
    .where(
      and(
        eq(schema.workerTaskEvents.taskName, "serp-fetch"),
        gte(schema.workerTaskEvents.createdAt, since),
      ),
    )
    .orderBy(desc(schema.workerTaskEvents.createdAt));

  const costRows: { date: string; cost: number }[] = [];
  for (const row of rows) {
    const summary = row.summary as { cost?: unknown } | null;
    const cost = typeof summary?.cost === "number" ? summary.cost : null;
    if (cost === null) continue;
    costRows.push({
      date: row.createdAt.toISOString().slice(0, 10),
      cost,
    });
  }

  return summarizeDataForSeoSpend(costRows, new Date().toISOString().slice(0, 10));
}

/** Pure: sums per-task cost from raw event summaries, keyed by serp_keyword_id. */
export function sumCostBySerpKeywordId(
  rows: readonly { summary: unknown }[],
): Map<number, number> {
  const totals = new Map<number, number>();
  for (const row of rows) {
    const summary = row.summary as
      | { serpKeywordId?: unknown; cost?: unknown }
      | null;
    const id =
      typeof summary?.serpKeywordId === "number" ? summary.serpKeywordId : null;
    const cost = typeof summary?.cost === "number" ? summary.cost : null;
    if (id === null || cost === null) continue;
    totals.set(id, (totals.get(id) ?? 0) + cost);
  }
  return totals;
}

export type DataForSeoKeywordRow = {
  id: number;
  keyword: string;
  locationCode: number;
  languageCode: string;
  device: string;
  active: boolean;
  lastMeasuredAt: string | null;
  costToDate: number;
  trackedByCount: number;
};

/**
 * Lists every technical unit (serp_keywords row) with its pause/resume state,
 * tracker count (0 if untracked by any project), and cumulative DataForSEO
 * spend attributed to it.
 */
export async function listDataForSeoKeywords(): Promise<DataForSeoKeywordRow[]> {
  const units = await db
    .select()
    .from(serpKeywords)
    .orderBy(desc(serpKeywords.lastMeasuredAt));
  if (units.length === 0) return [];

  const trackedCounts = await db
    .select({
      serpKeywordId: trackedKeywords.serpKeywordId,
      trackedByCount: count(trackedKeywords.id),
    })
    .from(trackedKeywords)
    .groupBy(trackedKeywords.serpKeywordId);
  const trackedCountById = new Map(
    trackedCounts.map((r) => [r.serpKeywordId, r.trackedByCount]),
  );

  const costRows = await db
    .select({ summary: schema.workerTaskEvents.summary })
    .from(schema.workerTaskEvents)
    .where(eq(schema.workerTaskEvents.taskName, "serp-fetch"));
  const costById = sumCostBySerpKeywordId(costRows);

  return units.map((unit) => ({
    id: unit.id,
    keyword: unit.keyword,
    locationCode: unit.locationCode,
    languageCode: unit.languageCode,
    device: unit.device,
    active: unit.active,
    lastMeasuredAt: unit.lastMeasuredAt ? unit.lastMeasuredAt.toISOString() : null,
    costToDate: costById.get(unit.id) ?? 0,
    trackedByCount: trackedCountById.get(unit.id) ?? 0,
  }));
}

/** Toggles a technical unit's active (pause/resume) flag. Returns whether a row was updated. */
export async function setSerpKeywordActive(
  id: number,
  active: boolean,
): Promise<boolean> {
  const rows = await db
    .update(serpKeywords)
    .set({ active })
    .where(eq(serpKeywords.id, id))
    .returning({ id: serpKeywords.id });
  return rows.length > 0;
}
