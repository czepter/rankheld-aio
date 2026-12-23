import { subtractDaysIso } from "#server/utils/date-window";
import {
  serpCarryDays,
  serpFetchFrequencyOn,
  type SerpFrequencyChange,
} from "~~/shared/utils/serp-fetch-frequency";

/**
 * Keywords of one project are measured daily, weekly or monthly. Counted day by
 * day, a monthly keyword would be missing on 29 of 30 days, and every chart
 * would have to treat those days as incomplete. Its last result therefore
 * stands for it until the next measurement is due.
 */

/** How far before a window a result can still count inside it. */
export const SERP_CARRY_LOOKBACK_DAYS = serpCarryDays("low");

type UnitDay = { serpKeywordId: number; date: string };

const key = (unit: number, date: string) => `${unit}|${date}`;

/**
 * Pure. `rows` and `measurements` may reach back SERP_CARRY_LOOKBACK_DAYS
 * before `startDate`; the result covers `[startDate, endDate]` only, oldest
 * first. Only days that something was measured on are filled, so no day is
 * invented. A day with a measurement of its own (also a failed one) is never
 * filled, and only a complete result is carried. How long it stands depends on
 * the unit's cadence on the day being filled, so `frequencyChanges` must hold
 * every switch from `startDate` on.
 */
export function carryForwardRankings<
  Row extends UnitDay,
  Measurement extends UnitDay & { status: string },
>({
  rows,
  measurements,
  units,
  frequencyChanges,
  startDate,
  endDate,
}: {
  rows: readonly Row[];
  measurements: readonly Measurement[];
  units: readonly { id: number; fetchFrequency: string }[];
  frequencyChanges: readonly SerpFrequencyChange[];
  startDate: string;
  endDate: string;
}): { rows: Row[]; measurements: Measurement[] } {
  const inWindow = (entry: UnitDay) =>
    entry.date >= startDate && entry.date <= endDate;
  const outRows = rows.filter(inWindow);
  const outMeasurements = measurements.filter(inWindow);

  const dates = [
    ...new Set([...outRows, ...outMeasurements].map((entry) => entry.date)),
  ].sort();
  const own = new Set(
    [...outRows, ...outMeasurements].map((entry) =>
      key(entry.serpKeywordId, entry.date),
    ),
  );
  const measurementByKey = new Map(
    measurements.map((m) => [key(m.serpKeywordId, m.date), m]),
  );

  for (const unit of units) {
    const changes = frequencyChanges.filter((c) => c.serpKeywordId === unit.id);
    if (changes.length === 0 && serpCarryDays(unit.fetchFrequency) === 0) {
      continue;
    }

    const complete = rows
      .filter((row) => {
        if (row.serpKeywordId !== unit.id) return false;
        const status = measurementByKey.get(key(unit.id, row.date))?.status;
        return status === undefined || status === "ok";
      })
      .sort((a, b) => a.date.localeCompare(b.date));

    for (const date of dates) {
      if (own.has(key(unit.id, date))) continue;
      const days = serpCarryDays(
        serpFetchFrequencyOn(date, unit.fetchFrequency, changes),
      );
      if (days === 0) continue;
      const source = complete.findLast((row) => row.date < date);
      if (!source || source.date < subtractDaysIso(date, days)) continue;

      outRows.push({ ...source, date });
      const measurement = measurementByKey.get(key(unit.id, source.date));
      if (measurement) outMeasurements.push({ ...measurement, date });
    }
  }

  return {
    rows: outRows.sort((a, b) => a.date.localeCompare(b.date)),
    measurements: outMeasurements,
  };
}
