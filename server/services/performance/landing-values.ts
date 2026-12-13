// Analytics landing pages of a window as the business value of a Search
// Console URL, shared by the page ranking (RANKH-66) and the query score of
// striking distance (RANKH-66b). Pure: the caller reads the rows.

import type { LandingPathTotals } from "#server/repositories/analytics-daily.repo";
import { sumNullable } from "~~/shared/utils/analytics-metrics";
import {
  landingPageKey,
  pageUrlKey,
} from "~~/shared/utils/analytics-url-match";
import {
  chooseValueBasis,
  type OpportunityLandingTotals,
  type OpportunityValueBasis,
} from "~~/shared/utils/opportunity-score";

export type LandingValues = {
  /** One unit for the whole project. */
  valueBasis: OpportunityValueBasis;
  /** The totals of the landing page a URL belongs to, or null. */
  totalsOfUrl: (url: string) => OpportunityLandingTotals | null;
};

/**
 * Landing rows summed per normalised host + path. Two spellings of one URL
 * (`/Blog`, `/blog/`) are one page, the rule of `matchLandingPage`.
 *
 * `engagementCapable` answers whether the source measures engaged sessions on
 * landing pages, for a window without a single row.
 */
export function indexLandingTotals(
  rows: readonly LandingPathTotals[],
  engagementCapable: boolean,
): LandingValues {
  const byKey = new Map<string, OpportunityLandingTotals>();
  let keyEventsInWindow = 0;
  let engagementInRows = false;

  for (const row of rows) {
    keyEventsInWindow += row.keyEvents ?? 0;
    engagementInRows ||= row.engagedSessions !== null;
    const key = landingPageKey(row.host, row.landingPath);
    if (key === null) continue;
    const known: OpportunityLandingTotals = byKey.get(key) ?? {
      sessions: 0,
      engagedSessions: null,
      keyEvents: null,
    };
    known.sessions += row.sessions;
    known.engagedSessions = sumNullable(
      known.engagedSessions,
      row.engagedSessions,
    );
    known.keyEvents = sumNullable(known.keyEvents, row.keyEvents);
    byKey.set(key, known);
  }

  return {
    valueBasis: chooseValueBasis(
      keyEventsInWindow,
      rows.length > 0 ? engagementInRows : engagementCapable,
    ),
    totalsOfUrl: (url) => {
      const key = pageUrlKey(url);
      return key === null ? null : (byKey.get(key) ?? null);
    },
  };
}
