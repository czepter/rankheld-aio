import type { RankingAlertItem } from "#server/emails/templates/rankingAlert";
import type { TrackedKeywordDto } from "~~/shared/types/serp-rankings";

// No repository imports here on purpose: every rule below is a pure function
// of one keyword's DTO, and keeping `#server/db` out of the module is what
// lets the unit tests exercise them without a database.

/**
 * How far a keyword has to move before it is worth waking someone up.
 *
 * Constants, not per-project settings: there is no notification settings UI
 * yet, and a threshold nobody can change is honest about that. When one
 * arrives these become the defaults it seeds from.
 */
export const ALERT_POSITION_THRESHOLD = 10;

/** Alerts below this rank are noise — nobody acts on a move from 78 to 91. */
export const ALERT_MAX_POSITION = 30;

/** Most alerts per mail. Beyond this the mail stops being a list and becomes a report. */
export const MAX_ALERTS_PER_EMAIL = 12;

/** Worst first: a drop out of the top 3 outranks a gain further down. */
const SEVERITY: Record<RankingAlertItem["kind"], number> = {
  lost: 0,
  left_top3: 1,
  drop: 2,
  left_top10: 3,
  overtaken: 4,
  entered_top3: 5,
  entered_top10: 6,
  gain: 7,
};

/** A keyword the alert run evaluates, with the day of the measurement that raised it. */
export type EvaluatedKeyword = {
  keyword: TrackedKeywordDto;
  /** UTC measurement day (`YYYY-MM-DD`) of `keyword.position`. */
  measuredOn: string;
};

/**
 * The alert one keyword earned from its newest evaluated measurement, as a
 * list of zero or one.
 *
 * A single move produces at most one alert: a keyword falling 4 → 17 crossed
 * both the top-3 and the top-10 line and moved 13 places, and mailing that as
 * three rows would say the same thing three times. The threshold crossings
 * win over the raw delta because "left the top 10" is the sentence a reader
 * acts on.
 *
 * A competitor overtake on the same night does not get a row of its own
 * either: it rides on the movement alert (`competitorDomain` set on a
 * non-`overtaken` kind), so the mail lists the keyword once with both facts.
 * Two rows for "babybauch shooting jena 46 → 17" read like a bug.
 */
export function detectKeywordAlerts(
  keyword: TrackedKeywordDto,
  measuredOn: string,
): RankingAlertItem[] {
  if (keyword.pending) return [];

  const previous = keyword.previousPosition;
  const current = keyword.position;
  const base = {
    keyword: keyword.keyword,
    previousPosition: previous,
    position: current,
    searchVolume: keyword.searchVolume,
    measuredOn,
  };

  const alerts: RankingAlertItem[] = [];

  // Falling out of the result set entirely. Nothing below can fire for it —
  // every positional rule needs two measured ranks — and it is the single
  // loudest thing a tracker can observe, so it short-circuits the rest.
  //
  // One measurement is enough: the SERP import re-queries any keyword that
  // lost a rank inside the alert range (see services/serp/miss-recheck.ts),
  // and the alert run only evaluates a measurement once it has settled
  // (alert-freshness.ts: no open task, untouched for ALERT_SETTLE_MS). By then
  // the recheck has landed, so a null here survived two independent queries,
  // not one off sample.
  if (current === null && previous !== null && previous <= ALERT_MAX_POSITION) {
    return [{ ...base, kind: "lost" }];
  }

  if (previous !== null && current !== null) {
    // Ranks are only interesting near the top: a keyword moving between 60
    // and 90 crosses the threshold every other week and means nothing.
    const relevant =
      Math.min(previous, current) <= ALERT_MAX_POSITION &&
      keyword.change !== null;

    if (relevant) {
      if (previous > 3 && current <= 3) {
        alerts.push({ ...base, kind: "entered_top3" });
      } else if (previous <= 3 && current > 3) {
        alerts.push({ ...base, kind: "left_top3" });
      } else if (previous > 10 && current <= 10) {
        alerts.push({ ...base, kind: "entered_top10" });
      } else if (previous <= 10 && current > 10) {
        alerts.push({ ...base, kind: "left_top10" });
      } else if ((keyword.change ?? 0) <= -ALERT_POSITION_THRESHOLD) {
        alerts.push({ ...base, kind: "drop" });
      } else if ((keyword.change ?? 0) >= ALERT_POSITION_THRESHOLD) {
        alerts.push({ ...base, kind: "gain" });
      }
    }
  }

  // Competitor overtake is a separate fact from own movement — you can hold
  // position 6 all week and still be passed — so it is not part of the
  // one-alert-per-move chain above.
  //
  // `wasAhead === false` is the whole point: "is ahead of us" is a state that
  // persists for weeks, and alerting on the state mails the same sentence
  // every night until the gap closes. Only the night the domain crossed us is
  // news. `null` (no previous measurement, or we were unranked then) stays
  // silent: an overtake cannot be claimed without the day it happened.
  const top = keyword.competitors?.top ?? null;
  if (
    top &&
    top.wasAhead === false &&
    current !== null &&
    current <= ALERT_MAX_POSITION &&
    top.rank < current
  ) {
    const overtake = {
      competitorDomain: top.domain,
      competitorPosition: top.rank,
    };
    const [movement] = alerts;
    return movement
      ? [{ ...movement, ...overtake }]
      : [{ ...base, kind: "overtaken", ...overtake }];
  }

  return alerts;
}

export function detectProjectAlerts(
  keywords: readonly EvaluatedKeyword[],
): RankingAlertItem[] {
  return keywords
    .flatMap((entry) => detectKeywordAlerts(entry.keyword, entry.measuredOn))
    .sort((a, b) => SEVERITY[a.kind] - SEVERITY[b.kind])
    .slice(0, MAX_ALERTS_PER_EMAIL);
}
