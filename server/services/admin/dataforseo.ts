import * as providerCostRepo from "#server/repositories/provider-cost.repo";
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
 * The spend summary: what the instance paid the provider, per UTC day.
 *
 * From the day the cost ledger started (`recordedSince`), the figure is
 * `provider_actual_daily`: one value per billed call or task, recorded when the
 * money is spent, so abandoned tasks count and a re-delivered result does not
 * count twice. Days before that come from the old source, the `summary.cost` of
 * the `serp-fetch` audit rows, because the ledger has no backfill and dropping
 * those days would empty the trend chart. Rows without a numeric cost are
 * skipped there.
 */
export async function getDataForSeoSpendSummary(): Promise<DataForSeoSpendSummary> {
  const since = costLookbackStart();
  const nowDate = new Date().toISOString().slice(0, 10);
  const sinceDay = since.toISOString().slice(0, 10);

  const [rows, ledgerDays, recordedSince] = await Promise.all([
    workerTaskEventRepo.listSerpFetchSummariesSince(since),
    providerCostRepo.sumActualDailyByDay(sinceDay, nowDate),
    providerCostRepo.findFirstActualDay(),
  ]);

  const costRows: { date: string; cost: number }[] = [];
  for (const row of rows) {
    const summary = row.summary as { cost?: unknown } | null;
    const cost = typeof summary?.cost === "number" ? summary.cost : null;
    if (cost === null) continue;
    const date = row.createdAt.toISOString().slice(0, 10);
    if (recordedSince !== null && date >= recordedSince) continue;
    costRows.push({ date, cost });
  }
  for (const day of ledgerDays) {
    costRows.push({ date: day.day, cost: day.costUsd });
  }

  return summarizeDataForSeoSpend(costRows, nowDate);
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
