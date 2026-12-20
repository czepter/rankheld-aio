import * as providerCostRepo from "#server/repositories/provider-cost.repo";
import type { ProjectChargedDailyRow } from "#server/repositories/provider-cost.repo";
import { requireProjectAccess } from "#server/services/projects/access";
import type {
  ProjectSpendHistory,
  ProjectSpendPeriod,
} from "~~/shared/types/spend";

/**
 * The time course of a project's use, from the daily rollup the admin cost page
 * reads too: the units (booked calls) per UTC day and feature. Open
 * reservations are not part of it, only what was booked. It is counted in
 * units and carries no amounts, so it reads the same whether or not the owners
 * may see money.
 */

export const PROJECT_SPEND_PERIODS = ["month", "90d", "months"] as const;

/** How many calendar months "months" looks back, the current one included. */
export const SPEND_HISTORY_MONTHS = 12;

/** Days of recent use the forecast of a month averages over. */
const FORECAST_DAYS = 7;

export function isProjectSpendPeriod(
  value: unknown,
): value is ProjectSpendPeriod {
  return (PROJECT_SPEND_PERIODS as readonly unknown[]).includes(value);
}

const utcDay = (at: Date) => at.toISOString().slice(0, 10);
const dayOf = (day: string) => new Date(`${day}T00:00:00.000Z`);

function daysInMonth(day: string): number {
  const [year, month] = day.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** The period, the one before it, and how far into that one the same span goes. */
export function spendRanges(period: ProjectSpendPeriod, now: Date) {
  const until = utcDay(now);
  if (period === "months") {
    const first = new Date(
      Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth() - (SPEND_HISTORY_MONTHS - 1),
        1,
      ),
    );
    return {
      since: utcDay(first),
      until,
      previousSince: null,
      previousUntil: null,
      previousSameSpanUntil: null,
    };
  }
  if (period === "month") {
    const since = `${until.slice(0, 8)}01`;
    const previousEnd = dayOf(since);
    previousEnd.setUTCDate(0);
    const previousUntil = utcDay(previousEnd);
    const previousSince = `${previousUntil.slice(0, 8)}01`;
    const sameDay = Math.min(
      Number(until.slice(8)),
      daysInMonth(previousSince),
    );
    return {
      since,
      until,
      previousSince,
      previousUntil,
      previousSameSpanUntil: `${previousSince.slice(0, 8)}${String(sameDay).padStart(2, "0")}`,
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
    previousSameSpanUntil: utcDay(previousEnd),
  };
}

function eachDay(since: string, until: string): string[] {
  const days: string[] = [];
  const cursor = dayOf(since);
  while (utcDay(cursor) <= until) {
    days.push(utcDay(cursor));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return days;
}

function eachMonth(since: string, until: string): string[] {
  const months: string[] = [];
  const last = until.slice(0, 7);
  const cursor = dayOf(`${since.slice(0, 7)}-01`);
  while (utcDay(cursor).slice(0, 7) <= last) {
    months.push(utcDay(cursor).slice(0, 7));
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return months;
}

const sum = (values: readonly number[]) =>
  values.reduce((total, value) => total + value, 0);

/** Units per key, adding the rows up. */
function tally<K extends string>(
  rows: readonly ProjectChargedDailyRow[],
  key: (row: ProjectChargedDailyRow) => K,
) {
  const byKey = new Map<K, Record<string, number>>();
  for (const row of rows) {
    if (row.calls <= 0) continue;
    const entry = byKey.get(key(row)) ?? {};
    entry[row.feature] = (entry[row.feature] ?? 0) + row.calls;
    byKey.set(key(row), entry);
  }
  return byKey;
}

/** Whole months only: the units expected by the end of the month. */
export function forecastMonth(
  dayCalls: readonly number[],
  today: string,
): number | null {
  const elapsed = Number(today.slice(8));
  /* The running day is only partly over, so it does not count as a rate. */
  const full = dayCalls.slice(0, elapsed - 1).slice(-FORECAST_DAYS);
  if (full.length === 0) return null;
  const rate = sum(full) / full.length;
  return Math.round(sum(dayCalls) + rate * (daysInMonth(today) - elapsed));
}

/** Pure: shapes the rows of one period and of the one before it. */
export function buildProjectSpendHistory(input: {
  period: ProjectSpendPeriod;
  since: string;
  until: string;
  rows: readonly ProjectChargedDailyRow[];
  previousRows: readonly ProjectChargedDailyRow[];
  /** Last day of the period before that counts against the same span. */
  previousSameSpanUntil: string | null;
  previousSince: string | null;
  previousUntil: string | null;
  recordedSince: string | null;
}): ProjectSpendHistory {
  const { period, rows, previousRows } = input;
  const featureTotals = tally(rows, () => "all").get("all") ?? {};
  const previousSpan = input.previousSameSpanUntil
    ? previousRows.filter((row) => row.day <= input.previousSameSpanUntil!)
    : [];
  const previousTotals = tally(previousSpan, () => "all").get("all") ?? {};

  const features = [
    ...new Set([...Object.keys(featureTotals), ...Object.keys(previousTotals)]),
  ]
    .map((feature) => ({
      feature,
      calls: featureTotals[feature] ?? 0,
      previousCalls: previousTotals[feature] ?? 0,
    }))
    .sort(
      (a, b) =>
        b.calls - a.calls ||
        b.previousCalls - a.previousCalls ||
        a.feature.localeCompare(b.feature),
    );

  const base = {
    period,
    since: input.since,
    until: input.until,
    calls: sum(Object.values(featureTotals)),
    features,
    recordedSince: input.recordedSince,
  };

  if (period === "months") {
    /* Nothing is shown from before the first booking. */
    const from = !input.recordedSince
      ? input.until
      : input.recordedSince > input.since
        ? input.recordedSince
        : input.since;
    const byMonth = tally(rows, (row) => row.day.slice(0, 7));
    return {
      ...base,
      since: `${from.slice(0, 7)}-01`,
      days: [],
      previousDays: [],
      months: eachMonth(from, input.until).map((month) => {
        const byFeature = byMonth.get(month) ?? {};
        return { month, calls: sum(Object.values(byFeature)), byFeature };
      }),
      forecast: null,
    };
  }

  const byDay = tally(rows, (row) => row.day);
  const days = eachDay(input.since, input.until).map((day) => {
    const byFeature = byDay.get(day) ?? {};
    return { day, calls: sum(Object.values(byFeature)), byFeature };
  });
  const previousByDay = tally(previousRows, (row) => row.day);
  return {
    ...base,
    days,
    previousDays:
      previousRows.length === 0 || !input.previousSince || !input.previousUntil
        ? []
        : eachDay(input.previousSince, input.previousUntil).map((day) => ({
            day,
            calls: sum(Object.values(previousByDay.get(day) ?? {})),
          })),
    months: [],
    forecast:
      period === "month"
        ? forecastMonth(
            days.map((day) => day.calls),
            input.until,
          )
        : null,
  };
}

export async function getProjectSpendHistory(
  userId: string,
  projectCuid: string,
  period: ProjectSpendPeriod,
  now: Date = new Date(),
): Promise<ProjectSpendHistory> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );
  const range = spendRanges(period, now);
  const [rows, previousRows, recordedSince] = await Promise.all([
    providerCostRepo.listChargedDailyForProject(
      project.id,
      range.since,
      range.until,
    ),
    range.previousSince && range.previousUntil
      ? providerCostRepo.listChargedDailyForProject(
          project.id,
          range.previousSince,
          range.previousUntil,
        )
      : Promise.resolve([]),
    providerCostRepo.findFirstChargedDayForProject(project.id),
  ]);
  return buildProjectSpendHistory({
    period,
    since: range.since,
    until: range.until,
    rows,
    previousRows,
    previousSince: range.previousSince,
    previousUntil: range.previousUntil,
    previousSameSpanUntil: range.previousSameSpanUntil,
    recordedSince,
  });
}
