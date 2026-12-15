import { buildClicksWindow } from "#server/services/annotations/clicks-window";
import type { AnnotationTimelineDailyRow } from "#server/services/annotations/types";
import { shiftIsoDate } from "#server/services/annotations/window";
import type { MeasureEffect } from "~~/shared/types/measures";

/** Days before and after the day a measure was done that are compared. */
export const WINDOW_DAYS = 14;

type Basis = MeasureEffect["basis"];
type Rows = readonly AnnotationTimelineDailyRow[];

/** Basis of the effect: the pages if there are any, otherwise the keywords. */
export function effectBasis(item: {
  keywords: readonly string[];
  pages: readonly string[];
}): Basis | null {
  if (item.pages.length > 0) return "pages";
  if (item.keywords.length > 0) return "keywords";
  return null;
}

/** Impression-weighted average position of the rows in `[from, to]`, null without any. */
function weightedPosition(rows: Rows, from: string, to: string) {
  let weight = 0;
  let sum = 0;
  for (const row of rows) {
    if (row.date < from || row.date > to) continue;
    if (row.position === null || row.impressions <= 0) continue;
    weight += row.impressions;
    sum += row.position * row.impressions;
  }
  return weight > 0 ? Math.round((sum / weight) * 10) / 10 : null;
}

/**
 * 14 days before against 14 days after the day a measure was done, for the
 * clicks of its linked targets. `clickRows` are the rows of the targets of the
 * basis, `positionRows` those the position is read from. `propertyClicks` is
 * the property's stored clicks per day, null without a property: the days
 * that count are the stored days of the property, a target without a row on
 * one of them had 0 clicks.
 */
export function computeMeasureEffect(input: {
  doneOn: string;
  basis: Basis;
  propertyClicks: ReadonlyMap<string, number> | null;
  clickRows: Rows;
  positionRows: Rows;
}): MeasureEffect {
  const { doneOn, basis } = input;
  const completeFrom = shiftIsoDate(doneOn, WINDOW_DAYS + 1);
  const withoutClicks = (
    status: MeasureEffect["clicks"]["status"],
  ): MeasureEffect => ({
    basis,
    clicks: { status, before: null, after: null, deltaPercent: null },
    position: { before: null, after: null },
    completeFrom,
  });

  if (!input.propertyClicks) return withoutClicks("no-property");

  const first = shiftIsoDate(doneOn, -WINDOW_DAYS);
  const last = shiftIsoDate(doneOn, WINDOW_DAYS);
  const rows = input.clickRows.filter(
    (row) => row.date >= first && row.date <= last,
  );
  if (rows.length === 0) return withoutClicks("no-data");

  const clicksOfTargets = new Map<string, number>();
  for (const row of rows) {
    clicksOfTargets.set(
      row.date,
      (clicksOfTargets.get(row.date) ?? 0) + row.clicks,
    );
  }
  const window = buildClicksWindow(
    doneOn,
    new Map(
      [...input.propertyClicks.keys()].map((day) => [
        day,
        clicksOfTargets.get(day) ?? 0,
      ]),
    ),
  );

  /* The position covers the same days as the clicks. */
  const compared =
    window.status === "complete" || window.status === "partial"
      ? window.status === "partial"
        ? window.afterFinalDays
        : WINDOW_DAYS
      : 0;

  return {
    basis,
    clicks: {
      status: window.status,
      before: window.before,
      after: window.after,
      deltaPercent: window.deltaPercent,
    },
    position:
      compared > 0
        ? {
            before: weightedPosition(
              input.positionRows,
              shiftIsoDate(doneOn, -compared),
              shiftIsoDate(doneOn, -1),
            ),
            after: weightedPosition(
              input.positionRows,
              shiftIsoDate(doneOn, 1),
              shiftIsoDate(doneOn, compared),
            ),
          }
        : { before: null, after: null },
    completeFrom,
  };
}
