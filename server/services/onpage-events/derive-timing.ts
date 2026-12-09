import type {
  PageIdentityRow,
  ResponseTimeShiftRow,
} from "#server/repositories/page.repo";
import type { OnpageEvent } from "~~/shared/types/onpage-events";

import { base } from "./derive-pages";

/**
 * Response time events. The repository already reduces the checks to the
 * first one of each stretch in which the median moved, so one slow spell is
 * one row however many checks it spans; this only names it.
 */
export function deriveResponseTimeEvents(
  rows: readonly ResponseTimeShiftRow[],
  pages: ReadonlyMap<number, PageIdentityRow>,
): OnpageEvent[] {
  const events: OnpageEvent[] = [];
  for (const row of rows) {
    const page = pages.get(row.pageId);
    if (!page) continue;
    const slower = row.direction === "slower";
    events.push(
      base(
        page,
        slower ? "response-slower" : "response-faster",
        "reachability",
        slower ? "warn" : "info",
        row.capturedMs,
        { msFrom: Math.round(row.beforeMs), msTo: Math.round(row.recentMs) },
        !slower,
      ),
    );
  }
  return events;
}
