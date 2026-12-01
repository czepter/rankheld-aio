import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import * as workerTaskEventRepo from "#server/repositories/worker-task-event.repo";
import {
  isSerpFetchFrequency,
  type SerpFetchFrequency,
} from "~~/shared/utils/serp-fetch-frequency";

/**
 * Split out of server/utils/dataforseo-admin.ts (spec 5.1). The three queries
 * moved to the repositories; the pure aggregation helpers below
 * (`summarizeDataForSeoSpend`, `sumCostBySerpKeywordId`) are unchanged and
 * keep their own unit tests.
 */

export type SpendRow = { date: string; cost: number };

export type DataForSeoSpendSummary = {
  today: number;
  month: number;
  trend: SpendRow[];
};

/**
 * How far back both cost views read.
 *
 * `getDataForSeoSpendSummary` already used 90 days. `listDataForSeoKeywords`
 * used no bound at all — a full scan of `worker_task_events`, a table that
 * grows with every job the worker layer runs, on a page an admin can refresh
 * at will. The two now share this window, which is also what makes the
 * per-keyword figure mean something a reader can check against the trend
 * chart next to it.
 */
const COST_LOOKBACK_DAYS = 90;

function costLookbackStart(): Date {
  const since = new Date();
  since.setUTCDate(since.getUTCDate() - COST_LOOKBACK_DAYS);
  return since;
}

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
 * per-task USD charge. Rows without a numeric cost are skipped.
 */
export async function getDataForSeoSpendSummary(): Promise<DataForSeoSpendSummary> {
  const rows =
    await workerTaskEventRepo.listSerpFetchSummariesSince(costLookbackStart());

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

  return summarizeDataForSeoSpend(
    costRows,
    new Date().toISOString().slice(0, 10),
  );
}

/** Pure: sums per-task cost from raw event summaries, keyed by serp_keyword_id. */
export function sumCostBySerpKeywordId(
  rows: readonly { summary: unknown }[],
): Map<number, number> {
  const totals = new Map<number, number>();
  for (const row of rows) {
    const summary = row.summary as {
      serpKeywordId?: unknown;
      cost?: unknown;
    } | null;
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
  /** Resolved cadence of the unit: the fastest one any active tracking asks for. */
  fetchFrequency: SerpFetchFrequency;
  active: boolean;
  lastMeasuredAt: string | null;
  /**
   * Spend attributed to this unit over the last `COST_LOOKBACK_DAYS`, NOT
   * over all time. Renamed from `costToDate` so the field cannot be read as
   * a lifetime total, because it never can be again — see
   * `COST_LOOKBACK_DAYS`.
   */
  costRecent: number;
  trackedByCount: number;
  /** Trackings of this unit that are active. 0 with `active` set means idle. */
  activeTrackedByCount: number;
};

export const DATAFORSEO_COST_LOOKBACK_DAYS = COST_LOOKBACK_DAYS;

/**
 * Lists every technical unit (serp_keywords row) with its pause/resume state,
 * tracker count (0 if untracked by any project), and recent DataForSEO spend.
 */
export async function listDataForSeoKeywords(): Promise<
  DataForSeoKeywordRow[]
> {
  const units = await serpKeywordRepo.listAllOrderedByLastMeasured();
  if (units.length === 0) return [];

  const trackedCounts = await trackedKeywordRepo.countBySerpKeywordId();
  const trackedCountById = new Map(
    trackedCounts.map((r) => [r.serpKeywordId, r]),
  );

  const costRows =
    await workerTaskEventRepo.listSerpFetchSummariesSince(costLookbackStart());
  const costById = sumCostBySerpKeywordId(costRows);

  return units.map((unit) => ({
    id: unit.id,
    keyword: unit.keyword,
    locationCode: unit.locationCode,
    languageCode: unit.languageCode,
    device: unit.device,
    // Same fallback as the enqueue cron: an unknown value runs weekly.
    fetchFrequency: isSerpFetchFrequency(unit.fetchFrequency)
      ? unit.fetchFrequency
      : "medium",
    active: unit.active,
    lastMeasuredAt: unit.lastMeasuredAt
      ? unit.lastMeasuredAt.toISOString()
      : null,
    costRecent: costById.get(unit.id) ?? 0,
    trackedByCount: trackedCountById.get(unit.id)?.trackedByCount ?? 0,
    activeTrackedByCount:
      trackedCountById.get(unit.id)?.activeTrackedByCount ?? 0,
  }));
}

/** Toggles a technical unit's active (pause/resume) flag. Returns whether a row was updated. */
export async function setSerpKeywordActive(
  id: number,
  active: boolean,
): Promise<boolean> {
  return serpKeywordRepo.setActive(id, active);
}
