import * as providerCostRepo from "#server/repositories/provider-cost.repo";
import type { ProjectChargedDailyRow } from "#server/repositories/provider-cost.repo";
import { requireOwnedProject } from "#server/services/projects/ownership";
import { roundLedgerUsd } from "~~/shared/utils/cost-estimate";
import type {
  ProjectSpendHistory,
  ProjectSpendPeriod,
} from "~~/shared/types/spend";

import { loadSpendSettings } from "./limits";

/**
 * The time course of a project's costs, from the daily rollup the admin cost
 * page reads too: what the project was charged per UTC day and feature. Open
 * reservations are not part of it, only what was booked. Amounts follow the
 * same rule as `GET …/spend`: only while owners may see them.
 */

export const PROJECT_SPEND_PERIODS = ["month", "90d"] as const;

export function isProjectSpendPeriod(
  value: unknown,
): value is ProjectSpendPeriod {
  return (PROJECT_SPEND_PERIODS as readonly unknown[]).includes(value);
}

const utcDay = (at: Date) => at.toISOString().slice(0, 10);

/** First and last UTC day of the period and of the one before it. */
export function spendRanges(period: ProjectSpendPeriod, now: Date) {
  const until = utcDay(now);
  if (period === "month") {
    const since = `${until.slice(0, 8)}01`;
    const previousUntil = new Date(`${since}T00:00:00.000Z`);
    previousUntil.setUTCDate(0);
    return {
      since,
      until,
      previousSince: `${utcDay(previousUntil).slice(0, 8)}01`,
      previousUntil: utcDay(previousUntil),
    };
  }
  const start = new Date(now);
  start.setUTCDate(start.getUTCDate() - 89);
  const previousEnd = new Date(start);
  previousEnd.setUTCDate(previousEnd.getUTCDate() - 1);
  const previousStart = new Date(previousEnd);
  previousStart.setUTCDate(previousStart.getUTCDate() - 89);
  return {
    since: utcDay(start),
    until,
    previousSince: utcDay(previousStart),
    previousUntil: utcDay(previousEnd),
  };
}

function eachDay(since: string, until: string): string[] {
  const days: string[] = [];
  const cursor = new Date(`${since}T00:00:00.000Z`);
  while (utcDay(cursor) <= until) {
    days.push(utcDay(cursor));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return days;
}

const sum = (values: readonly number[]) =>
  values.reduce((total, value) => total + value, 0);

/** Pure: shapes the rows of one period and the totals of the one before. */
export function buildProjectSpendHistory(input: {
  period: ProjectSpendPeriod;
  since: string;
  until: string;
  rows: readonly ProjectChargedDailyRow[];
  previousRows: readonly ProjectChargedDailyRow[];
  showAmounts: boolean;
  recordedSince: string | null;
}): ProjectSpendHistory {
  const { rows, previousRows, showAmounts } = input;
  const amount = (usd: number) => (showAmounts ? roundLedgerUsd(usd) : null);

  const byDay = new Map<string, { usd: number; calls: number }>();
  const byFeature = new Map<
    string,
    { usd: number; calls: number; cached: number }
  >();
  for (const row of rows) {
    const day = byDay.get(row.day) ?? { usd: 0, calls: 0 };
    day.usd += row.chargedUsd;
    day.calls += row.calls;
    byDay.set(row.day, day);

    const feature = byFeature.get(row.feature) ?? {
      usd: 0,
      calls: 0,
      cached: 0,
    };
    feature.usd += row.chargedUsd;
    feature.calls += row.calls;
    feature.cached += row.cachedCalls;
    byFeature.set(row.feature, feature);
  }

  const totalUsd = sum(rows.map((row) => row.chargedUsd));
  const previousCalls = sum(previousRows.map((row) => row.calls));
  const previousUsd = sum(previousRows.map((row) => row.chargedUsd));

  return {
    period: input.period,
    since: input.since,
    until: input.until,
    amountsVisible: showAmounts,
    totalUsd: amount(totalUsd),
    calls: sum(rows.map((row) => row.calls)),
    cachedCalls: sum(rows.map((row) => row.cachedCalls)),
    previous:
      previousRows.length === 0
        ? null
        : { totalUsd: amount(previousUsd), calls: previousCalls },
    days: eachDay(input.since, input.until).map((day) => {
      const entry = byDay.get(day);
      return {
        day,
        usd: amount(entry?.usd ?? 0),
        calls: entry?.calls ?? 0,
      };
    }),
    features: [...byFeature]
      .map(([feature, row]) => ({
        feature,
        calls: row.calls,
        cachedCalls: row.cached,
        amountUsd: amount(row.usd),
        usd: row.usd,
      }))
      .sort(
        (a, b) =>
          (showAmounts ? b.usd - a.usd : 0) ||
          b.calls - a.calls ||
          a.feature.localeCompare(b.feature),
      )
      .map(({ usd: _usd, ...row }) => row),
    recordedSince: input.recordedSince,
  };
}

export async function getProjectSpendHistory(
  userId: string,
  projectCuid: string,
  period: ProjectSpendPeriod,
  now: Date = new Date(),
): Promise<ProjectSpendHistory> {
  const project = await requireOwnedProject(userId, projectCuid);
  const range = spendRanges(period, now);
  const [settings, rows, previousRows, recordedSince] = await Promise.all([
    loadSpendSettings(),
    providerCostRepo.listChargedDailyForProject(
      project.id,
      range.since,
      range.until,
    ),
    providerCostRepo.listChargedDailyForProject(
      project.id,
      range.previousSince,
      range.previousUntil,
    ),
    providerCostRepo.findFirstChargedDayForProject(project.id),
  ]);
  return buildProjectSpendHistory({
    period,
    since: range.since,
    until: range.until,
    rows,
    previousRows,
    showAmounts: settings.ownersSeeAmounts,
    recordedSince,
  });
}
