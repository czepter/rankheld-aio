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

/**
 * Every alert one keyword earned in last night's run.
 *
 * A single move produces at most one alert: a keyword falling 4 → 17 crossed
 * both the top-3 and the top-10 line and moved 13 places, and mailing that as
 * three rows would say the same thing three times. The threshold crossings
 * win over the raw delta because "left the top 10" is the sentence a reader
 * acts on.
 */
export function detectKeywordAlerts(
  keyword: TrackedKeywordDto,
): RankingAlertItem[] {
  if (keyword.pending) return [];

  const previous = keyword.previousPosition;
  const current = keyword.position;
  const base = {
    keyword: keyword.keyword,
    previousPosition: previous,
    position: current,
    searchVolume: keyword.searchVolume,
  };

  const alerts: RankingAlertItem[] = [];

  // Falling out of the result set entirely. Nothing below can fire for it —
  // every positional rule needs two measured ranks — and it is the single
  // loudest thing a tracker can observe, so it short-circuits the rest.
  //
  // Confirmed only after two consecutive misses (today's and last night's run
  // both unmatched): a single off night for a borderline keyword — rank
  // ~20-30, low search volume — is ordinary SERP noise (different
  // datacenter, local-pack variance), not a loss. Firing on night one trains
  // readers to ignore the mail; the last known good rank (two runs back)
  // carries the alert's context since `previous` is null by the time this
  // confirms.
  const lastKnownPosition = keyword.twoRunsAgoPosition ?? null;
  if (
    current === null &&
    previous === null &&
    lastKnownPosition !== null &&
    lastKnownPosition <= ALERT_MAX_POSITION
  ) {
    return [{ ...base, previousPosition: lastKnownPosition, kind: "lost" }];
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
    alerts.push({
      ...base,
      kind: "overtaken",
      competitorDomain: top.domain,
      competitorPosition: top.rank,
    });
  }

  return alerts;
}

export function detectProjectAlerts(
  keywords: readonly TrackedKeywordDto[],
): RankingAlertItem[] {
  return keywords
    .flatMap((keyword) => detectKeywordAlerts(keyword))
    .sort((a, b) => SEVERITY[a.kind] - SEVERITY[b.kind])
    .slice(0, MAX_ALERTS_PER_EMAIL);
}
