import { describe, expect, it } from "vitest";

import {
  ALERT_MAX_POSITION,
  ALERT_POSITION_THRESHOLD,
  MAX_ALERTS_PER_EMAIL,
  detectKeywordAlerts,
  detectProjectAlerts,
} from "#server/services/notifications/alert-rules";
import type { TrackedKeywordDto } from "~~/shared/types/serp-rankings";

/**
 * `change` is `previousRank - currentRank`, so a keyword at 17 that was at 4
 * carries change -13. Building the fixture from that pair rather than passing
 * `change` directly keeps the tests honest about the sign convention.
 */
function keyword(
  overrides: Partial<TrackedKeywordDto> & {
    position: number | null;
    previousPosition?: number | null;
    twoRunsAgoPosition?: number | null;
  },
): TrackedKeywordDto {
  const { previousPosition = null, ...rest } = overrides;
  const change =
    rest.position !== null && previousPosition !== null
      ? previousPosition - rest.position
      : null;

  return {
    id: "k1",
    keyword: "laufschuhe herren",
    device: "desktop",
    locationCode: 2276,
    languageCode: "de",
    source: "manual",
    targetPageUrl: null,
    active: true,
    fetchFrequency: "medium",
    previousPosition,
    change,
    features: [],
    searchVolume: 5400,
    lastMeasuredAt: "2026-09-06T04:00:00.000Z",
    pending: false,
    rankingUrl: null,
    rankingTitle: null,
    rankingPage: null,
    competitors: { top: null, ahead: 0, onSerp: 0, tracked: 0 },
    cannibalizationUrls: [],
    groupId: null,
    groupName: null,
    ...rest,
  } as TrackedKeywordDto;
}

/** One tracked competitor listed ahead of (or behind) us on today's SERP. */
function competitors({
  rank,
  wasAhead,
}: {
  rank: number;
  wasAhead: boolean | null;
}): TrackedKeywordDto["competitors"] {
  return {
    top: {
      domain: "konkurrent.de",
      label: null,
      rank,
      placesAhead: null,
      wasAhead,
    },
    ahead: 1,
    onSerp: 3,
    tracked: 5,
  };
}

describe("detectKeywordAlerts", () => {
  it("reports a fall out of the top 10 once, not once per rule it satisfies", () => {
    // 4 -> 17 leaves the top 10 AND exceeds the position threshold. The
    // threshold crossing wins: "left the top 10" is the sentence a reader
    // acts on, "-13 positions" is the same news stated twice.
    const alerts = detectKeywordAlerts(
      keyword({ position: 17, previousPosition: 4 }),
    );

    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      kind: "left_top10",
      previousPosition: 4,
      position: 17,
    });
  });

  it("reports leaving the top 3 for a keyword that actually was in it", () => {
    const alerts = detectKeywordAlerts(
      keyword({ position: 8, previousPosition: 2 }),
    );
    expect(alerts.map((a) => a.kind)).toEqual(["left_top3"]);
  });

  it("reports entering the top 3", () => {
    const alerts = detectKeywordAlerts(
      keyword({ position: 3, previousPosition: 6 }),
    );
    expect(alerts.map((a) => a.kind)).toEqual(["entered_top3"]);
  });

  it("reports a plain drop that crosses no threshold line", () => {
    const alerts = detectKeywordAlerts(
      keyword({
        position: 11 + ALERT_POSITION_THRESHOLD,
        previousPosition: 11,
      }),
    );
    expect(alerts.map((a) => a.kind)).toEqual(["drop"]);
  });

  it("stays silent below the position threshold", () => {
    const alerts = detectKeywordAlerts(
      keyword({ position: 16, previousPosition: 11 }),
    );
    expect(alerts).toEqual([]);
  });

  it("stays silent deep in the results, however far the keyword moved", () => {
    const alerts = detectKeywordAlerts(
      keyword({
        position: 90,
        previousPosition: ALERT_MAX_POSITION + 30,
      }),
    );
    expect(alerts).toEqual([]);
  });

  it("stays silent for a keyword that has never been measured", () => {
    expect(
      detectKeywordAlerts(keyword({ position: null, pending: true })),
    ).toEqual([]);
  });

  it("stays quiet on the first missed run — a single off night is noise, not a loss", () => {
    // Ranked 7 two runs ago, still ranked 7 last night, missing tonight: only
    // one miss so far, so no alert yet.
    const alerts = detectKeywordAlerts(
      keyword({
        position: null,
        previousPosition: 7,
        twoRunsAgoPosition: 7,
      }),
    );
    expect(alerts).toEqual([]);
  });

  it("reports a keyword that fell out of the results after two consecutive misses", () => {
    // Ranked 7 two runs ago, missed last night, missed again tonight: the
    // alert carries the last confirmed rank, since last night's run is null.
    const alerts = detectKeywordAlerts(
      keyword({
        position: null,
        previousPosition: null,
        twoRunsAgoPosition: 7,
      }),
    );

    expect(alerts.map((a) => a.kind)).toEqual(["lost"]);
    expect(alerts[0]).toMatchObject({ previousPosition: 7, position: null });
  });

  it("does not report a keyword that was already deep before it vanished", () => {
    expect(
      detectKeywordAlerts(
        keyword({
          position: null,
          previousPosition: null,
          twoRunsAgoPosition: ALERT_MAX_POSITION + 1,
        }),
      ),
    ).toEqual([]);
  });

  it("does not report a keyword with no confirmed rank before the miss streak", () => {
    // No third measured day (new keyword, or gap beyond the lookback) — there
    // is nothing to confirm the loss against.
    expect(
      detectKeywordAlerts(
        keyword({ position: null, previousPosition: null }),
      ),
    ).toEqual([]);
  });

  it("reports a competitor overtake alongside the keyword's own move", () => {
    const alerts = detectKeywordAlerts(
      keyword({
        position: 6,
        previousPosition: 5,
        competitors: competitors({ rank: 4, wasAhead: false }),
      }),
    );

    expect(alerts.map((a) => a.kind)).toEqual(["overtaken"]);
    expect(alerts[0]).toMatchObject({
      competitorDomain: "konkurrent.de",
      competitorPosition: 4,
    });
  });

  it("does not report a competitor that ranks behind us", () => {
    const alerts = detectKeywordAlerts(
      keyword({
        position: 4,
        previousPosition: 4,
        competitors: competitors({ rank: 9, wasAhead: false }),
      }),
    );
    expect(alerts).toEqual([]);
  });

  it("stays quiet about a competitor that was already ahead yesterday", () => {
    // The mail that prompted this: the same domain sat ahead for days and the
    // alert re-sent itself every night, because "is ahead" is a state, not an
    // event. Only the crossing is news.
    const alerts = detectKeywordAlerts(
      keyword({
        position: 13,
        previousPosition: 13,
        competitors: competitors({ rank: 5, wasAhead: true }),
      }),
    );
    expect(alerts).toEqual([]);
  });

  it("stays quiet when yesterday cannot be compared at all", () => {
    const alerts = detectKeywordAlerts(
      keyword({
        position: 13,
        previousPosition: null,
        competitors: competitors({ rank: 5, wasAhead: null }),
      }),
    );
    expect(alerts).toEqual([]);
  });
});

describe("detectProjectAlerts", () => {
  it("puts the worst alert first and caps the list", () => {
    const keywords = [
      keyword({ id: "a", keyword: "gain", position: 2, previousPosition: 14 }),
      keyword({
        id: "b",
        keyword: "left top 3",
        position: 8,
        previousPosition: 2,
      }),
      keyword({
        id: "c",
        keyword: "left top 10",
        position: 14,
        previousPosition: 8,
      }),
    ];

    expect(detectProjectAlerts(keywords).map((a) => a.kind)).toEqual([
      "left_top3",
      "left_top10",
      "entered_top3",
    ]);
  });

  it("never mails more than the cap", () => {
    const many = Array.from({ length: MAX_ALERTS_PER_EMAIL + 5 }, (_, i) =>
      keyword({
        id: `k${i}`,
        keyword: `kw ${i}`,
        position: 8,
        previousPosition: 2,
      }),
    );
    expect(detectProjectAlerts(many)).toHaveLength(MAX_ALERTS_PER_EMAIL);
  });
});
