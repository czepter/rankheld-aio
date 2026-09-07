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
  left_top3: 0,
  drop: 1,
  left_top10: 2,
  overtaken: 3,
  entered_top3: 4,
  entered_top10: 5,
  gain: 6,
};

/**
 * `TrackedKeywordDto.change` is `previousRank - currentRank` (positive =
 * moved towards 1), so the previous rank is the current one plus the change.
 * Null whenever either day was unranked, which is exactly when a positional
 * alert cannot be stated honestly.
 */
function previousPosition(keyword: TrackedKeywordDto): number | null {
  if (keyword.position === null || keyword.change === null) return null;
  return keyword.position + keyword.change;
}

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

  const previous = previousPosition(keyword);
  const current = keyword.position;
  const base = {
    keyword: keyword.keyword,
    previousPosition: previous,
    position: current,
    searchVolume: keyword.searchVolume,
  };

  const alerts: RankingAlertItem[] = [];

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
  const top = keyword.competitors?.top ?? null;
  if (
    top &&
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
