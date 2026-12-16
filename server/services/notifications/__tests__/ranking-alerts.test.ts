import { describe, expect, it } from "vitest";

import {
  ALERT_MAX_POSITION,
  ALERT_POSITION_THRESHOLD,
  MAX_ALERTS_PER_EMAIL,
  detectKeywordAlerts,
  detectProjectAlerts,
  detectVolatility,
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

/** Day of the measurement the fixtures stand for. */
const MEASURED_ON = "2026-09-06";

const alertsFor = (k: TrackedKeywordDto) => detectKeywordAlerts(k, MEASURED_ON);
const evaluated = (k: TrackedKeywordDto) => ({
  keyword: k,
  measuredOn: MEASURED_ON,
  history: [],
});

/** The rule reads history newest first; the series below are written oldest first. */
const newestFirst = (oldestFirst: readonly (number | null)[]) =>
  [...oldestFirst].reverse();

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
    const alerts = alertsFor(keyword({ position: 17, previousPosition: 4 }));

    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      kind: "left_top10",
      previousPosition: 4,
      position: 17,
    });
  });

  it("reports leaving the top 3 for a keyword that actually was in it", () => {
    const alerts = alertsFor(keyword({ position: 8, previousPosition: 2 }));
    expect(alerts.map((a) => a.kind)).toEqual(["left_top3"]);
  });

  it("reports entering the top 3", () => {
    const alerts = alertsFor(keyword({ position: 3, previousPosition: 6 }));
    expect(alerts.map((a) => a.kind)).toEqual(["entered_top3"]);
  });

  it("reports a plain drop that crosses no threshold line", () => {
    const alerts = alertsFor(
      keyword({
        position: 11 + ALERT_POSITION_THRESHOLD,
        previousPosition: 11,
      }),
    );
    expect(alerts.map((a) => a.kind)).toEqual(["drop"]);
  });

  it("stays silent below the position threshold", () => {
    const alerts = alertsFor(keyword({ position: 16, previousPosition: 11 }));
    expect(alerts).toEqual([]);
  });

  it("stays silent deep in the results, however far the keyword moved", () => {
    const alerts = alertsFor(
      keyword({
        position: 90,
        previousPosition: ALERT_MAX_POSITION + 30,
      }),
    );
    expect(alerts).toEqual([]);
  });

  it("stays silent for a keyword that has never been measured", () => {
    expect(alertsFor(keyword({ position: null, pending: true }))).toEqual([]);
  });

  it("reports a keyword that fell out of the results", () => {
    // The import already re-crawled this miss, so one night confirms it.
    const alerts = alertsFor(keyword({ position: null, previousPosition: 7 }));

    expect(alerts.map((a) => a.kind)).toEqual(["lost"]);
    expect(alerts[0]).toMatchObject({ previousPosition: 7, position: null });
  });

  it("does not report a keyword that was already deep before it vanished", () => {
    expect(
      alertsFor(
        keyword({ position: null, previousPosition: ALERT_MAX_POSITION + 1 }),
      ),
    ).toEqual([]);
  });

  it("stays silent when neither side of the pair is ranked", () => {
    // Not repeating yesterday's loss is the marker's job now
    // (alert-freshness.test.ts, ranking-alerts-run.test.ts): a weekly unit
    // still carries the same pair a night later.
    expect(
      alertsFor(keyword({ position: null, previousPosition: null })),
    ).toEqual([]);
  });

  it("carries the day of the measurement that raised the alert", () => {
    const [alert] = detectKeywordAlerts(
      keyword({ position: 17, previousPosition: 4 }),
      "2026-09-02",
    );
    expect(alert).toMatchObject({
      kind: "left_top10",
      measuredOn: "2026-09-02",
    });
  });

  it("reports an overtake on its own when the keyword barely moved", () => {
    const alerts = alertsFor(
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

  it("folds an overtake into the movement alert of the same keyword", () => {
    // The mail that prompted this listed "babybauch shooting jena 46 → 17"
    // twice: once as a sharp gain, once as overtaken. One keyword, one row.
    const alerts = alertsFor(
      keyword({
        position: 17,
        previousPosition: 46,
        competitors: competitors({ rank: 1, wasAhead: false }),
      }),
    );

    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      kind: "gain",
      previousPosition: 46,
      position: 17,
      competitorDomain: "konkurrent.de",
      competitorPosition: 1,
    });
  });

  it("does not report a competitor that ranks behind us", () => {
    const alerts = alertsFor(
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
    const alerts = alertsFor(
      keyword({
        position: 13,
        previousPosition: 13,
        competitors: competitors({ rank: 5, wasAhead: true }),
      }),
    );
    expect(alerts).toEqual([]);
  });

  it("stays quiet when yesterday cannot be compared at all", () => {
    const alerts = alertsFor(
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

    expect(
      detectProjectAlerts(keywords.map(evaluated)).map((a) => a.kind),
    ).toEqual(["left_top3", "left_top10", "entered_top3"]);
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
    expect(detectProjectAlerts(many.map(evaluated))).toHaveLength(
      MAX_ALERTS_PER_EMAIL,
    );
  });
});

describe("re-entering the top 10 or top 3", () => {
  it("says back in top 10 when a measurement before the current one was already in it", () => {
    // 3, 6, 6, 6, 6, 7, 5, 13, 17, 9: it left on the 13 and is back on the 9.
    const alerts = detectKeywordAlerts(
      keyword({ position: 9, previousPosition: 17 }),
      MEASURED_ON,
      newestFirst([null, 3, 6, 6, 6, 6, 7, 5, 13, 17, 9]),
    );
    expect(alerts.map((a) => a.kind)).toEqual(["reentered_top10"]);
  });

  it("keeps new in top 10 when the history never reached it", () => {
    const alerts = detectKeywordAlerts(
      keyword({ position: 9, previousPosition: 17 }),
      MEASURED_ON,
      newestFirst([null, null, 40, 25, 17, 9]),
    );
    expect(alerts.map((a) => a.kind)).toEqual(["entered_top10"]);
  });

  it("does not count the current measurement as an earlier visit", () => {
    const alerts = detectKeywordAlerts(
      keyword({ position: 9, previousPosition: 17 }),
      MEASURED_ON,
      [9, 17],
    );
    expect(alerts.map((a) => a.kind)).toEqual(["entered_top10"]);
  });

  it("says back in top 3 only for an earlier top 3, not for an earlier top 10", () => {
    const k = keyword({ position: 2, previousPosition: 8 });
    expect(
      detectKeywordAlerts(k, MEASURED_ON, [2, 8, 3, 9]).map((a) => a.kind),
    ).toEqual(["reentered_top3"]);
    expect(
      detectKeywordAlerts(k, MEASURED_ON, [2, 8, 6, 9]).map((a) => a.kind),
    ).toEqual(["entered_top3"]);
  });

  it("ranks it with the entered kinds", () => {
    const keywords = [
      keyword({ id: "a", keyword: "gain", position: 2, previousPosition: 14 }),
      keyword({ id: "b", keyword: "back", position: 9, previousPosition: 17 }),
    ].map((k, i) => ({
      ...evaluated(k),
      history: i === 1 ? [9, 17, 4] : [],
    }));
    expect(detectProjectAlerts(keywords).map((a) => a.kind)).toEqual([
      "entered_top3",
      "reentered_top10",
    ]);
  });
});

describe("detectVolatility", () => {
  const volatility = (series: readonly (number | null)[]) =>
    detectVolatility(newestFirst(series));

  it("flags the keyword of the reported mail", () => {
    expect(volatility([3, 6, 6, 6, 6, 7, 5, 13, 17, 9])).toEqual({
      best: 3,
      worst: 17,
      unranked: false,
      measurements: 10,
    });
  });

  it("flags a keyword that swings across the whole range", () => {
    expect(volatility([46, 17, 18, 18, 16, 15, 17, 16, 21, 14])).toMatchObject({
      best: 14,
      worst: 46,
    });
  });

  it("flags a keyword that keeps dropping out and coming back", () => {
    expect(volatility([9, null, 9, null, 9])).toEqual({
      best: 9,
      worst: 9,
      unranked: true,
      measurements: 5,
    });
  });

  it("does not flag a keyword that wobbles inside a narrow band", () => {
    expect(volatility([null, 13, 15, 13, 14, 15, 17, 9, 14, 15])).toBeNull();
  });

  it("does not flag a one-day blip", () => {
    expect(volatility([5, 5, 5, 18, 5])).toBeNull();
    expect(volatility([4, 4, 4, 4, 17])).toBeNull();
  });

  it("does not flag a steady climb", () => {
    expect(volatility([40, 34, 28, 22, 16, 9])).toBeNull();
  });

  it("does not flag a single drop", () => {
    expect(volatility([5, 5, 6, 6, 25, 26])).toBeNull();
  });

  it("only looks at the newest ten measurements", () => {
    const old = [3, 30, 3, 30, 3, 30];
    const calm = [12, 12, 13, 12, 12, 13, 12, 12, 13, 12];
    expect(volatility([...old, ...calm])).toBeNull();
  });

  it("is null without any history", () => {
    expect(detectVolatility([])).toBeNull();
  });
});

describe("volatility on the alert row", () => {
  it("rides on every kind, lost and overtaken included", () => {
    const history = newestFirst([3, 6, 6, 6, 6, 7, 5, 13, 17, 9]);
    const gain = detectKeywordAlerts(
      keyword({ position: 9, previousPosition: 30 }),
      MEASURED_ON,
      history,
    );
    expect(gain[0]).toMatchObject({
      kind: "reentered_top10",
      volatility: { best: 3, worst: 17, unranked: false, measurements: 10 },
    });

    const lost = detectKeywordAlerts(
      keyword({ position: null, previousPosition: 7 }),
      MEASURED_ON,
      newestFirst([3, 17, 3, 17, 3, 17, 7, null]),
    );
    expect(lost[0]).toMatchObject({
      kind: "lost",
      volatility: expect.anything(),
    });

    const overtaken = detectKeywordAlerts(
      keyword({
        position: 6,
        previousPosition: 5,
        competitors: competitors({ rank: 4, wasAhead: false }),
      }),
      MEASURED_ON,
      newestFirst([3, 17, 3, 17, 3, 17, 5, 6]),
    );
    expect(overtaken[0]).toMatchObject({
      kind: "overtaken",
      volatility: expect.anything(),
    });
  });

  it("leaves the field off a calm keyword", () => {
    const [alert] = detectKeywordAlerts(
      keyword({ position: 17, previousPosition: 4 }),
      MEASURED_ON,
      newestFirst([4, 4, 4, 17]),
    );
    expect(alert).not.toHaveProperty("volatility");
  });
});
