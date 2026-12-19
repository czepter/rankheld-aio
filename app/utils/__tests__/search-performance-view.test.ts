import { describe, expect, it } from "vitest";
import type { BingOverviewData } from "~~/shared/types/bing";
import { germanT } from "../../test/locale-t";
import {
  bingAsTotals,
  bingCrawlKpis,
  bingNoticeKey,
  bingStrip,
  combinedKpis,
  combinedTopPages,
  dailyClickPoints,
  listMode,
  sideCells,
  sideColumns,
  sumPercentDelta,
  summedClickPoints,
} from "../search-performance-view";

const google = {
  totalClicks: 412,
  totalImpressions: 18_640,
  avgCtr: 0.022,
  avgPosition: 14.3,
  clicksDeltaPercent: 9,
  impressionsDeltaPercent: 12,
  ctrDeltaPoints: -0.1,
  positionDelta: -0.8,
};

const bingOverview = (patch: Partial<BingOverviewData> = {}) =>
  ({
    totalClicks: 118,
    totalImpressions: 5940,
    avgCtr: 0.0199,
    avgPosition: 11.9,
    clicksDeltaPercent: 6,
    impressionsDeltaPercent: 4,
    ctrDeltaPoints: 0,
    positionDelta: -0.3,
    trend: [],
    crawl: {
      crawledPages: 1318,
      inIndex: 1202,
      crawlErrors: 7,
    },
    linkTotal: 342,
    ...patch,
  }) as BingOverviewData;

describe("which table a list draws", () => {
  const input = { includeGoogle: true, includeBing: true, bingUsable: true };

  it("draws both sources side by side", () => {
    expect(listMode(input)).toBe("all");
  });

  it("draws Google as today without Bing", () => {
    expect(listMode({ ...input, includeBing: false })).toBe("google");
  });

  it("draws Bing alone for the Bing source", () => {
    expect(listMode({ ...input, includeGoogle: false })).toBe("bing");
  });

  it("falls back to Google when Bing is hidden or failed", () => {
    expect(listMode({ ...input, bingUsable: false })).toBe("google");
    expect(
      listMode({ includeGoogle: false, includeBing: true, bingUsable: false }),
    ).toBe("google");
  });
});

describe("a filter Bing cannot honour", () => {
  const hidden = { usable: false, reason: "country_filter" } as const;

  it("leaves the Bing table empty under the Bing source", () => {
    expect(
      listMode({
        includeGoogle: false,
        includeBing: true,
        bingUsable: false,
        bingOutcome: hidden,
      }),
    ).toBe("bing");
  });

  it("falls back to Google next to Google", () => {
    expect(
      listMode({
        includeGoogle: true,
        includeBing: true,
        bingUsable: false,
        bingOutcome: hidden,
      }),
    ).toBe("google");
  });

  it("still falls back to Google when Bing failed", () => {
    expect(
      listMode({
        includeGoogle: false,
        includeBing: true,
        bingUsable: false,
        bingOutcome: { usable: false, reason: "not-connected" },
      }),
    ).toBe("google");
  });
});

describe("why Bing is missing", () => {
  const base = { includeBing: true, requestFailed: false };

  it("says nothing while Bing loads or was not asked", () => {
    expect(bingNoticeKey({ ...base, outcome: null })).toBeNull();
    expect(
      bingNoticeKey({ includeBing: false, requestFailed: true, outcome: null }),
    ).toBeNull();
  });

  it("names a failed request and a filter Bing cannot honour", () => {
    expect(bingNoticeKey({ ...base, requestFailed: true, outcome: null })).toBe(
      "searchPerformance.bingFailed",
    );
    expect(
      bingNoticeKey({
        ...base,
        outcome: { usable: false, reason: "country_filter" },
      }),
    ).toBe("searchPerformance.bingFilterHidden");
    expect(
      bingNoticeKey({
        ...base,
        outcome: { usable: false, reason: "brand_filter" },
      }),
    ).toBe("bing.kpi.brandHidden");
  });
});

describe("the cells of one source", () => {
  const side = { clicks: 1234, impressions: 56_789, ctr: 2.17, position: 4.5 };

  it("formats the figures and keeps the values to sort by", () => {
    expect(sideCells("g", side, "de")).toMatchObject({
      gClicks: "1.234",
      gImpressions: "56.789",
      gPosition: "4,5",
      gClicksSort: 1234,
      gPositionSort: 4.5,
    });
  });

  it("leaves dashes and no value for a source without the row, never 0", () => {
    const cells = sideCells("b", null, "de");

    expect(cells.bClicks).toBe("—");
    expect(cells.bPosition).toBe("—");
    expect(cells.bClicksSort).toBeNull();
    expect(cells.bPositionSort).toBeNull();
  });

  it("keeps an unknown position a dash with a null sort value", () => {
    const cells = sideCells("b", { ...side, position: null }, "de");

    expect(cells.bPosition).toBe("—");
    expect(cells.bPositionSort).toBeNull();
  });

  it("names the four columns of a source under one group", () => {
    const columns = sideColumns("b", "Bing", {
      clicks: "Klicks",
      impressions: "Impr.",
      ctr: "CTR",
      position: "Pos.",
    });

    expect(columns.map((column) => column.key)).toEqual([
      "bClicks",
      "bImpressions",
      "bCtr",
      "bPosition",
    ]);
    expect(columns.every((column) => column.group === "Bing")).toBe(true);
  });
});

describe("the sum of two changes", () => {
  it("compares the sums of the previous values", () => {
    /* 100 -> 110 and 100 -> 90: 200 -> 200. */
    expect(
      sumPercentDelta(
        { value: 110, deltaPercent: 10 },
        { value: 90, deltaPercent: -10 },
      ),
    ).toBeCloseTo(0);
    expect(
      sumPercentDelta(
        { value: 200, deltaPercent: 100 },
        { value: 100, deltaPercent: 0 },
      ),
    ).toBeCloseTo(50);
  });

  it("has no change unless both parts have one", () => {
    expect(
      sumPercentDelta(
        { value: 1, deltaPercent: null },
        { value: 1, deltaPercent: 5 },
      ),
    ).toBeNull();
  });

  it("has no change when one part fell to zero", () => {
    expect(
      sumPercentDelta(
        { value: 0, deltaPercent: -100 },
        { value: 10, deltaPercent: 0 },
      ),
    ).toBeNull();
  });

  it("has no change when there was nothing before", () => {
    expect(
      sumPercentDelta(
        { value: 5, deltaPercent: -100 },
        { value: 5, deltaPercent: -100 },
      ),
    ).toBeNull();
  });
});

describe("the combined KPI strip", () => {
  const strip = (hasSum = true) =>
    combinedKpis(germanT, google, bingAsTotals(bingOverview()), "de", hasSum);

  it("sums clicks and impressions and keeps the split", () => {
    const [clicks, impressions] = strip();

    expect(clicks).toMatchObject({
      kind: "sum",
      value: "530",
      google: "412",
      bing: "118",
    });
    expect(impressions).toMatchObject({ value: "24.580" });
  });

  it("gives click rate and position one line per source, never one number", () => {
    const [, , ctr, position] = strip();

    expect(ctr).toMatchObject({
      kind: "duo",
      google: { value: "2,20", unit: "%" },
      bing: { value: "1,99", unit: "%" },
    });
    expect(position).toMatchObject({
      kind: "duo",
      google: { value: "14,3" },
      bing: { value: "11,9" },
    });
    expect(JSON.stringify([ctr, position])).not.toContain("sum");
  });

  it("shows a dash instead of a sum Bing cannot take part in", () => {
    const [clicks] = strip(false);

    expect(clicks).toMatchObject({ value: "—", google: "412", bing: "118" });
  });

  it("shows a dash for the Bing side when Bing has no totals", () => {
    const [clicks, , ctr] = combinedKpis(germanT, google, null, "de", true);

    expect(clicks).toMatchObject({ value: "—", bing: "—" });
    expect(ctr).toMatchObject({ bing: { value: "—" } });
  });
});

describe("the Bing strip", () => {
  it("reads the weekly position as weekly", () => {
    const kpis = bingStrip(germanT, "ready", bingOverview(), "de");
    const position = kpis.find((kpi) => kpi.key === "position");

    expect(kpis.map((kpi) => kpi.key)).toEqual([
      "clicks",
      "impressions",
      "ctr",
      "position",
    ]);
    expect(position?.value).toBe("11,9");
    expect(position?.note).toBe("wöchentlich");
  });

  it("has no position and no change for a period without whole weeks", () => {
    const position = bingStrip(
      germanT,
      "ready",
      bingOverview({ avgPosition: null, positionDelta: null }),
      "de",
    ).find((kpi) => kpi.key === "position");

    expect(position?.value).toBe("—");
    expect(position?.change).toBeNull();
  });

  it("keeps the labels and says why while there is no answer", () => {
    const kpis = bingStrip(germanT, "loading", null, "de");

    expect(kpis).toHaveLength(4);
    expect(kpis.every((kpi) => kpi.value === "—")).toBe(true);
    expect(kpis[0]!.note).toBe("Lädt …");
  });

  it("lists the crawl tiles", () => {
    expect(
      bingCrawlKpis(germanT, bingOverview(), "de").map((kpi) => [
        kpi.key,
        kpi.value,
      ]),
    ).toEqual([
      ["crawledPages", "1.318"],
      ["inIndex", "1.202"],
      ["crawlErrors", "7"],
      ["inLinks", "342"],
    ]);
  });
});

describe("the daily clicks", () => {
  const window = { startDate: "2026-12-01", endDate: "2026-12-04" };

  it("has a point per day and a gap where a source has no day", () => {
    expect(
      dailyClickPoints([{ date: "2026-12-02", clicks: 5 }], window),
    ).toEqual([
      { date: "2026-12-01", value: null },
      { date: "2026-12-02", value: 5 },
      { date: "2026-12-03", value: null },
      { date: "2026-12-04", value: null },
    ]);
  });

  it("sums only the days both sources have", () => {
    const g = dailyClickPoints(
      [
        { date: "2026-12-01", clicks: 10 },
        { date: "2026-12-02", clicks: 20 },
      ],
      window,
    );
    const b = dailyClickPoints([{ date: "2026-12-02", clicks: 4 }], window);

    expect(summedClickPoints(g, b).map((point) => point.value)).toEqual([
      null,
      24,
      null,
      null,
    ]);
  });
});

describe("the top pages with Bing beside them", () => {
  const top = [
    {
      id: "p1",
      url: "https://x.de/a/",
      path: "/a",
      secondary: "",
      value: "266",
    },
    {
      id: "p2",
      url: "https://x.de/b",
      path: "/b",
      secondary: "",
      value: "90",
    },
  ];

  it("joins on the page, then on the URL, and dashes a missing page", () => {
    const rows = combinedTopPages(
      top,
      [
        { url: "https://x.de/a", pageId: "p1", clicks: 31 },
        { url: "https://x.de/c", pageId: null, clicks: 77 },
      ],
      "de",
    );

    expect(rows.map((row) => [row.path, row.value, row.bingValue])).toEqual([
      ["/a", "266", "31"],
      ["/b", "90", "—"],
    ]);
  });
});
