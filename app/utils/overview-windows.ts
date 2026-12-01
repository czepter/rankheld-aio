import type { MoverSource } from "~~/shared/types/movers";
import { shiftIsoDay } from "./iso-day";

/**
 * The overview compares fixed periods instead of offering a period filter.
 * Every window is computed here, once, with both ends inclusive.
 */
export type OverviewWindow = { startDate: string; endDate: string };

export function overviewWindows(today: string, gscDataThrough: string | null) {
  const back = (from: string, days: number): OverviewWindow => ({
    startDate: shiftIsoDay(from, -days),
    endDate: from,
  });

  return {
    /* 28 days against the 28 before. It ends on the newest data day: a window
       ending today would hold two to four empty days and push every change
       below zero. */
    gsc: {
      ...back(gscDataThrough ?? today, 27),
      compare: "previous" as const,
    },
    /* Three weeks, so there is a measurement at least seven days back even
       for keywords that are measured weekly. */
    serp: { ...back(today, 20), compare: "previous" as const },
    onpage: { ...back(today, 7), compare: "previous" as const },
    /* The Search Console movers compare the last 7 days with the 7 before,
       counted from today, and the query only reads rows inside the window. A
       shorter window leaves "the 7 before" empty and no query ever moves. */
    movers: { ...back(today, 14), compare: "previous" as const },
    /* Where a SERP or OnPage mover is looked at. A SERP movement lies between
       the two newest measurements, searched as far back as the server's
       RECENT_RANKINGS_LOOKBACK_DAYS (90); keywords on the slowest cadence are
       measured only every 30 days. */
    movement: { ...back(today, 90), compare: "previous" as const },
    /* The position chart. */
    board: { ...back(today, 29), compare: "previous" as const },
  };
}

/**
 * The period a mover's detail page opens on: it has to contain the movement
 * that was clicked. The Search Console window ends on the newest data day, a
 * few days ago, and would cut off newer SERP and OnPage measurements.
 */
export const moverDetailWindow = (
  source: MoverSource,
  windows: ReturnType<typeof overviewWindows>,
) => (source === "gsc" ? windows.gsc : windows.movement);

export const windowQuery = (window: {
  startDate: string;
  endDate: string;
  compare: string;
}) =>
  new URLSearchParams({
    startDate: window.startDate,
    endDate: window.endDate,
    compare: window.compare,
  }).toString();
