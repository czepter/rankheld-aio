import { subtractDaysIso } from "#server/utils/date-window";
import {
  serpCarryDays,
  serpFetchFrequencyOn,
  type SerpFrequencyChange,
} from "~~/shared/utils/serp-fetch-frequency";

/**
 * Keywords of one project are measured daily, weekly or monthly. Counted day by
 * day, a monthly keyword would be missing on 29 of 30 days, and every chart
 * would have to treat those days as incomplete. Its newest measurement therefore
 * stands for it until the next one is due.
 */

/** How far before a window a result can still count inside it. */
export const SERP_CARRY_LOOKBACK_DAYS = serpCarryDays("low");

type UnitDay = { serpKeywordId: number; date: string };

const key = (unit: number, date: string) => `${unit}|${date}`;

/**
 * Pure. `rows` and `measurements` may reach back SERP_CARRY_LOOKBACK_DAYS
 * before `startDate`; the result covers `[startDate, endDate]` only, oldest
 * first. Only days that something was measured on are filled, so no day is
 * invented, and a day with a measurement of its own (also a failed one) is
 * never filled.
 *
 * The newest measurement before a day decides it, whatever it says (RANKH-138):
 * its row and its measurement row are copied onto the day. A list that ended
 * early or a failure (no row at all) therefore leaves the day as unknown as it
 * was measured; an older result never takes its place. How long a measurement
 * stands depends on the unit's cadence on the day being filled, so
 * `frequencyChanges` must hold every switch from `startDate` on.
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
  const rowByKey = new Map(
    rows.map((row) => [key(row.serpKeywordId, row.date), row]),
  );
  const measurementByKey = new Map(
    measurements.map((m) => [key(m.serpKeywordId, m.date), m]),
  );

  for (const unit of units) {
    const changes = frequencyChanges.filter((c) => c.serpKeywordId === unit.id);
    if (changes.length === 0 && serpCarryDays(unit.fetchFrequency) === 0) {
      continue;
    }

    const measuredOn = [...rows, ...measurements]
      .filter((entry) => entry.serpKeywordId === unit.id)
      .map((entry) => entry.date)
      .sort();

    for (const date of dates) {
      if (own.has(key(unit.id, date))) continue;
      const days = serpCarryDays(
        serpFetchFrequencyOn(date, unit.fetchFrequency, changes),
      );
      if (days === 0) continue;
      const source = measuredOn.findLast((day) => day < date);
      if (!source || source < subtractDaysIso(date, days)) continue;

      const row = rowByKey.get(key(unit.id, source));
      if (row) outRows.push({ ...row, date });
      const measurement = measurementByKey.get(key(unit.id, source));
      if (measurement) outMeasurements.push({ ...measurement, date });
    }
  }

  return {
    rows: outRows.sort((a, b) => a.date.localeCompare(b.date)),
    measurements: outMeasurements,
  };
}
