import type {
  PositionVolatility,
  RankingAlertItem,
} from "#server/emails/templates/rankingAlert";
import type { TrackedKeywordDto } from "~~/shared/types/serp-rankings";
import { STABLE_POSITION_SPREAD } from "~~/shared/utils/serp-diagnosis";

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

/**
 * Newest measurements the volatility rule looks at. Ten nightly days is long
 * enough that one blip cannot satisfy it and short enough that a keyword which
 * settled a month ago is not still called unstable.
 */
export const VOLATILITY_WINDOW = 10;

/** Worst first: a drop out of the top 3 outranks a gain further down. */
const SEVERITY: Record<RankingAlertItem["kind"], number> = {
  lost: 0,
  left_top3: 1,
  drop: 2,
  left_top10: 3,
  overtaken: 4,
  entered_top3: 5,
  reentered_top3: 5,
  entered_top10: 6,
  reentered_top10: 6,
  gain: 7,
};

/** A keyword the alert run evaluates, with the day of the measurement that raised it. */
export type EvaluatedKeyword = {
  keyword: TrackedKeywordDto;
  /** UTC measurement day (`YYYY-MM-DD`) of `keyword.position`. */
  measuredOn: string;
  /**
   * Own ranks of the eligible measurements up to and including
   * `keyword.position`, newest first (null: not found). Empty when there is
   * nothing to say about the past.
   */
  history: readonly (number | null)[];
};

/**
 * Whether a keyword that just crossed into the top `line` had been there
 * before. The pair alone cannot tell: 17 → 9 reads the same for a keyword
 * that never was in the top 10 and for one that dipped out for two days. The
 * current measurement is skipped, it is the crossing itself.
 */
const wasThereBefore = (history: readonly (number | null)[], line: number) =>
  history.slice(1).some((rank) => rank !== null && rank <= line);

/**
 * Whether a keyword's recent ranks jump around rather than move.
 *
 * A jump is a change of more than STABLE_POSITION_SPREAD between two ranked
 * days, or a switch between ranked and unranked. Volatile needs at least
 * three jumps, at least one up and one down (a steady climb or a single drop
 * is a trend, not noise), and either a wide spread or repeated disappearing:
 * a keyword wobbling between 9 and 17 is annoying, not newsworthy.
 *
 * `history` is newest first, like everything the candidate loader hands over.
 */
export function detectVolatility(
  history: readonly (number | null)[],
): PositionVolatility | null {
  const window = history.slice(0, VOLATILITY_WINDOW).reverse();
  let ups = 0;
  let downs = 0;
  let switches = 0;
  for (let i = 1; i < window.length; i++) {
    const before = window[i - 1]!;
    const after = window[i]!;
    if (before === null && after === null) continue;
    if (before === null || after === null) {
      switches += 1;
      if (after === null) downs += 1;
      else ups += 1;
    } else if (Math.abs(after - before) > STABLE_POSITION_SPREAD) {
      if (after < before) ups += 1;
      else downs += 1;
    }
  }

  const ranked = window.filter((rank): rank is number => rank !== null);
  if (ranked.length === 0) return null;
  const best = Math.min(...ranked);
  const worst = Math.max(...ranked);
  const volatile =
    ups + downs >= 3 &&
    ups >= 1 &&
    downs >= 1 &&
    (worst - best >= ALERT_POSITION_THRESHOLD || switches >= 2);

  return volatile
    ? {
        best,
        worst,
        unranked: ranked.length < window.length,
        measurements: window.length,
      }
    : null;
}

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
 *
 * Whatever the kind, the row also says when the keyword has been jumping
 * around: "back in the top 10" means little without the news that it was in
 * and out all week.
 */
export function detectKeywordAlerts(
  keyword: TrackedKeywordDto,
  measuredOn: string,
  history: readonly (number | null)[] = [],
): RankingAlertItem[] {
  const alerts = detectMovementAlerts(keyword, measuredOn, history);
  const volatility = alerts.length > 0 ? detectVolatility(history) : null;
  return volatility
    ? alerts.map((alert) => ({ ...alert, volatility }))
    : alerts;
}

function detectMovementAlerts(
  keyword: TrackedKeywordDto,
  measuredOn: string,
  history: readonly (number | null)[],
): RankingAlertItem[] {
  // Unknown is not lost, and there is no position to compare (RANKH-115).
  if (keyword.pending || keyword.positionUnknown) return [];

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
        alerts.push({
          ...base,
          kind: wasThereBefore(history, 3) ? "reentered_top3" : "entered_top3",
        });
      } else if (previous <= 3 && current > 3) {
        alerts.push({ ...base, kind: "left_top3" });
      } else if (previous > 10 && current <= 10) {
        alerts.push({
          ...base,
          kind: wasThereBefore(history, 10)
            ? "reentered_top10"
            : "entered_top10",
        });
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
    .flatMap((entry) =>
      detectKeywordAlerts(entry.keyword, entry.measuredOn, entry.history),
    )
    .sort((a, b) => SEVERITY[a.kind] - SEVERITY[b.kind])
    .slice(0, MAX_ALERTS_PER_EMAIL);
}
