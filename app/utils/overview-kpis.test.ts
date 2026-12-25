import { describe, expect, it } from "vitest";

import type { SerpTrendPoint } from "~~/shared/types/serp-rankings";
import {
  comparedPeriods,
  onpageBaselineDate,
  onpageCardState,
  onpageKpis,
  OVERVIEW_LOAD_ERROR,
  serpCardState,
  searchConsoleKpis,
  serpBasis,
  serpTrackingKpis,
  type OnpageOverview,
} from "./overview-kpis";
import { englishT, germanT } from "../test/locale-t";

const gsc = {
  totalClicks: 34686,
  totalImpressions: 1_150_000,
  avgCtr: 0.0302,
  avgPosition: 12.4,
  clicksDeltaPercent: 12.4,
  impressionsDeltaPercent: -8.1,
  ctrDeltaPoints: 0.1,
  positionDelta: -0.8,
};

describe("searchConsoleKpis", () => {
  it("shows four numbers with coloured changes", () => {
    expect(
      searchConsoleKpis(germanT, gsc).map((kpi) => [
        kpi.label,
        kpi.value,
        kpi.unit,
        kpi.change,
        kpi.tone,
      ]),
    ).toEqual([
      ["Klicks", "34.686", undefined, "+12,4 %", "better"],
      ["Impressionen", "1,15", "Mio.", "−8,1 %", "worse"],
      ["CTR", "3,02", "%", "+0,1 Punkte", "better"],
      ["Ø Position", "12,4", undefined, "0,8 besser", "better"],
    ]);
  });

  it("writes the change words in the app's language", () => {
    const changes = searchConsoleKpis(englishT, gsc).map((kpi) => kpi.change);

    expect(changes.slice(2)).toEqual(["+0,1 points", "0,8 better"]);
  });

  it("leaves the change out without a comparison and the position without data", () => {
    const kpis = searchConsoleKpis(germanT, {
      ...gsc,
      totalImpressions: 999_999,
      avgPosition: 0,
      clicksDeltaPercent: null,
      positionDelta: null,
    });

    expect(kpis[0]!.change).toBeNull();
    expect(kpis[1]).toMatchObject({ value: "999.999", unit: undefined });
    expect(kpis[3]).toMatchObject({ value: "—", change: null });
  });
});

const serpDay = (date: string, count: number, trackedCount: number) =>
  ({
    date,
    trackedCount,
    top1: count,
    top3: count + 1,
    top10: count + 2,
    pagesTop10: null,
  }) as SerpTrendPoint;

describe("sparklines and meters of the overview cards", () => {
  const day = (date: string, extra = {}) => ({
    date,
    clicks: 10,
    impressions: 200,
    ctr: 0.05,
    position: 8,
    ...extra,
  });
  const window = { startDate: "2026-11-25", endDate: "2026-11-28" };

  it("pads the Search Console days and inverts the position", () => {
    const trend = [
      day("2026-11-26"),
      day("2026-11-28", { impressions: 0, position: 0 }),
    ];
    const kpis = searchConsoleKpis(germanT, gsc, {
      trend: trend as never,
      window,
    });
    const spark = (key: string) => kpis.find((kpi) => kpi.key === key)?.spark;
    expect(spark("clicks")).toEqual([null, 10, null, 10]);
    expect(spark("ctr")).toEqual([null, 0.05, null, null]);
    expect(spark("position")).toEqual([null, 8, null, null]);
    expect(kpis.map((kpi) => kpi.sparkInverted)).toEqual([
      false,
      false,
      false,
      true,
    ]);
  });

  it("draws no Search Console spark without the daily trend", () => {
    expect(
      searchConsoleKpis(germanT, gsc).every((kpi) => kpi.spark === undefined),
    ).toBe(true);
  });

  it("keeps SERP gap days as null", () => {
    const trend = [
      serpDay("2026-11-22", 11, 300),
      { ...serpDay("2026-11-23", 12, 300), top1: null, pagesTop10: null },
      serpDay("2026-11-24", 13, 300),
    ];
    const kpis = serpTrackingKpis(germanT, trend);
    expect(kpis.find((kpi) => kpi.key === "top1")?.spark).toEqual([
      11,
      null,
      13,
    ]);
    expect(kpis.find((kpi) => kpi.key === "pagesTop10")?.spark).toHaveLength(3);
  });

  it("gives the OnPage shares a meter and no spark", () => {
    const kpis = onpageKpis(germanT, onpage);
    expect(kpis.map((kpi) => kpi.meter ?? null)).toEqual([
      null,
      null,
      onpage.summary!.cwvGoodPct,
      onpage.summary!.sitemapCoveragePct,
    ]);
    expect(kpis.every((kpi) => kpi.spark === undefined)).toBe(true);
  });
});

describe("serpTrackingKpis", () => {
  const trend = [
    serpDay("2026-11-22", 11, 300),
    serpDay("2026-11-29", 14, 312),
  ];

  it("derives value and week-over-week change per count", () => {
    expect(
      serpTrackingKpis(germanT, trend).map((kpi) => [
        kpi.value,
        kpi.change,
        kpi.tone,
      ]),
    ).toEqual([
      ["14", "+3", "better"],
      ["15", "+3", "better"],
      ["16", "+3", "better"],
      ["—", null, "neutral"],
    ]);
  });

  it("names the day and keyword count the numbers rest on", () => {
    expect(serpBasis(trend)).toEqual({
      asOf: "2026-11-29",
      baselineDate: "2026-11-22",
      keywords: 312,
    });
    expect(serpBasis([])).toBeNull();
  });
});

const onpage: OnpageOverview = {
  trend: [
    { date: "2026-11-20" },
    { date: "2026-11-22", pagesLive: 1266 },
    { date: "2026-11-29", pagesLive: 1284 },
  ],
  summary: {
    pagesLive: 1284,
    pagesPending: 4,
    pagesUnreachable: 0,
    httpErrors: 29,
    cwvGoodPct: 71,
    sitemapCoveragePct: 94.5,
  },
  deltas: {
    pagesLive: 18,
    httpErrors: 10,
    cwvGoodPct: 3,
    sitemapCoveragePct: 0,
  },
  measuredOn: "2026-11-29",
};

describe("onpageKpis", () => {
  it("compares with the oldest rollup day of the window", () => {
    expect(onpageBaselineDate(onpage)).toBe("2026-11-22");
    expect(
      onpageKpis(germanT, onpage).map((kpi) => [
        kpi.label,
        kpi.value,
        kpi.change,
        kpi.tone,
      ]),
    ).toEqual([
      ["Seiten live", "1.284", "+18", "neutral"],
      ["HTTP-Fehler", "29", "+10", "worse"],
      ["CWV gut", "71", "+3 Punkte", "better"],
      ["Sitemap-Abdeckung", "94,5", "±0", "neutral"],
    ]);
  });

  it("draws no change for a live snapshot or a single rollup day", () => {
    const live = { ...onpage, deltas: {} };
    const single = {
      ...onpage,
      trend: [{ date: "2026-11-29", pagesLive: 1284 }],
    };

    for (const value of [live, single]) {
      expect(onpageBaselineDate(value)).toBeNull();
      expect(onpageKpis(germanT, value).map((kpi) => kpi.change)).toEqual([
        null,
        null,
        null,
        null,
      ]);
    }
  });

  it("treats a snapshot that knows no page as nothing yet", () => {
    const empty = {
      ...onpage,
      deltas: {},
      summary: {
        pagesLive: 0,
        pagesPending: 0,
        pagesUnreachable: 0,
        httpErrors: 0,
        cwvGoodPct: null,
        sitemapCoveragePct: null,
      },
    };

    expect(onpageKpis(germanT, empty)).toEqual([]);
    expect(
      onpageKpis(germanT, {
        ...empty,
        summary: { ...empty.summary, pagesUnreachable: 3 },
      }),
    ).toHaveLength(4);
  });

  it("shows a dash without a CWV share and nothing without a summary", () => {
    const unmeasured = {
      ...onpage,
      summary: { ...onpage.summary!, cwvGoodPct: null },
    };

    expect(onpageKpis(germanT, unmeasured)[2]).toMatchObject({
      value: "—",
      unit: undefined,
      change: null,
    });
    expect(onpageKpis(germanT, { ...onpage, summary: null })).toEqual([]);
  });
});

describe("comparedPeriods", () => {
  it("names the period and the equal one before it", () => {
    expect(
      comparedPeriods(germanT, {
        startDate: "2026-11-11",
        endDate: "2026-12-08",
      }),
    ).toBe("11.11.–08.12. gegenüber 14.10.–10.11.");
  });

  it("adds the years across a year boundary", () => {
    expect(
      comparedPeriods(germanT, {
        startDate: "2026-12-29",
        endDate: "2027-01-04",
      }),
    ).toBe("29.12.2026–04.01.2027 gegenüber 22.12.–28.12.");
  });
});

describe("serpCardState", () => {
  const trend = [
    serpDay("2026-11-22", 11, 300),
    serpDay("2026-11-29", 14, 312),
  ];

  it("shows the numbers with their basis once they are there", () => {
    expect(serpCardState(germanT, "success", trend)).toMatchObject({
      subtitle: "312 Keywords, Stand 29.11. gegenüber 22.11.",
      notice: null,
      offerKeywords: false,
    });
    expect(serpCardState(germanT, "success", trend).kpis).toHaveLength(4);
  });

  it("writes one keyword in the singular", () => {
    expect(
      serpCardState(germanT, "success", [serpDay("2026-11-29", 1, 1)]).subtitle,
    ).toBe("1 Keyword, Stand 29.11.");
  });

  it("reports a failed request as a failure, not as no measurements", () => {
    expect(serpCardState(germanT, "error", [])).toMatchObject({
      kpis: [],
      notice: germanT(OVERVIEW_LOAD_ERROR),
      offerKeywords: false,
    });
  });

  it.each(["idle", "pending"] as const)(
    "claims nothing while the request is %s",
    (status) => {
      expect(serpCardState(germanT, status, [])).toMatchObject({
        kpis: [],
        notice: "Lädt …",
        offerKeywords: false,
      });
    },
  );

  it("says there is nothing only after an empty answer", () => {
    expect(serpCardState(germanT, "success", [])).toMatchObject({
      notice: "Keine vergleichbaren Messungen.",
      offerKeywords: true,
    });
  });
});

describe("onpageCardState", () => {
  const nothing = { trend: [], summary: null, deltas: {}, measuredOn: null };

  it("claims no day and no missing pages after a failed request", () => {
    expect(onpageCardState(germanT, nothing, true)).toEqual({
      subtitle: undefined,
      kpis: [],
      notice: germanT(OVERVIEW_LOAD_ERROR),
    });
  });

  it("names the empty and the compared state", () => {
    expect(onpageCardState(germanT, nothing, false)).toMatchObject({
      subtitle: undefined,
      notice: "Keine Seiten erfasst.",
    });
    expect(onpageCardState(germanT, onpage, false)).toMatchObject({
      subtitle: "Stand 29.11. gegenüber 22.11.",
      notice: null,
    });
  });
});
