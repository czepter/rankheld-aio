import { and, desc, eq, gte } from "drizzle-orm";

import { db, schema } from "~~/server/db";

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
