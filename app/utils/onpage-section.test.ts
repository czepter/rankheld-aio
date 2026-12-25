import { describe, expect, it } from "vitest";

import {
  cwvGoodLine,
  cwvVitals,
  exceedsRollupLookback,
  hasProblem,
  knowsOnpagePages,
  onpageStrip,
  ANY_PROBLEM,
  CWV_PROBLEM,
  NOT_OK,
  SITEMAP_NOT_OK,
  problemFilter,
  problemPageCount,
  problemSubtitle,
  problemTypes,
  sitemapRows,
  sitemapSubtitle,
  statusStack,
  type OnpageTrendResponse,
  type TechnicalPage,
} from "./onpage-section";
import { germanT } from "../test/locale-t";

const page = (extra: Partial<TechnicalPage> = {}): TechnicalPage => ({
  statusCode: 200,
  cwvStatus: "good",
  inSitemap: true,
  ...extra,
});

/* Seven pages, five of them with a problem, some with two or three. */
const pages = [
  page(),
  page({ statusCode: null, cwvStatus: null }),
  page({ statusCode: 404, inSitemap: false, cwvStatus: "poor" }),
  page({ statusCode: 404 }),
  page({ statusCode: 410, inSitemap: false }),
  page({ statusCode: 503 }),
  page({ cwvStatus: "needs-improvement", inSitemap: false }),
];

const summary: NonNullable<OnpageTrendResponse["summary"]> = {
  pagesLive: 120,
  pagesPending: 0,
  pagesUnreachable: 0,
  http2xx: 100,
  http3xx: 4,
  http4xx: 3,
  http5xx: 1,
  httpUnknown: 0,
  httpErrors: 4,
  cwvGoodPct: 71.4,
  cwvMeasured: 70,
  lcpP75: 2.34,
  inpP75: 180.6,
  clsP75: 0.051,
  sitemapCovered: 94,
  sitemapMissing: 6,
  sitemapOrphaned: 2,
  sitemapCoveragePct: 94,
};

const trend = (
  extra: Partial<OnpageTrendResponse> = {},
): OnpageTrendResponse => ({
  trend: [
    { date: "2026-11-23", pagesLive: 110 },
    { date: "2026-11-30", pagesLive: 120 },
  ],
  summary,
  deltas: {
    pagesLive: 10,
    httpErrors: 0,
    cwvGoodPct: null,
    sitemapCoveragePct: -1.5,
  },
  measuredOn: "2026-11-30",
  ...extra,
});

describe("problem pages", () => {
  it("counts each page once however many problems it has", () => {
    expect(problemPageCount(pages)).toBe(5);
    expect(problemSubtitle(pages, germanT)).toBe("5 Seiten betroffen");
    expect(problemSubtitle([page({ statusCode: 500 })], germanT)).toBe(
      "1 Seite betroffen",
    );
  });

  it("lists the types that occur, largest first, relative to the largest", () => {
    expect(
      problemTypes(pages, germanT).map((type) => [
        type.key,
        type.count,
        type.pct,
      ]),
    ).toEqual([
      ["notInSitemap", 3, 100],
      ["notFound", 2, (2 / 3) * 100],
      ["clientError", 1, (1 / 3) * 100],
      ["serverError", 1, (1 / 3) * 100],
      ["cwvPoor", 1, (1 / 3) * 100],
      ["cwvNeedsImprovement", 1, (1 / 3) * 100],
    ]);
  });

  it("filters the list to exactly the pages a row counts", () => {
    for (const type of problemTypes(pages, germanT)) {
      expect(pages.filter(problemFilter(type.key)!.matches)).toHaveLength(
        type.count,
      );
    }
    expect(pages.filter(problemFilter(ANY_PROBLEM)!.matches)).toHaveLength(
      problemPageCount(pages),
    );
  });

  it("filters the chart and note links to what they count", () => {
    const list = [
      page({ statusCode: 200 }),
      page({ statusCode: 301, inSitemap: false }),
      page({ statusCode: 404, inSitemap: true }),
      page({ statusCode: null, inSitemap: true }),
      page({ statusCode: 200, cwvStatus: "poor" }),
    ];
    const of = (key: string) =>
      list.filter(problemFilter(key)!.matches).map((p) => p.statusCode);

    expect(of(NOT_OK)).toEqual([301, 404]);
    expect(of(SITEMAP_NOT_OK)).toEqual([404, null]);
    expect(of(CWV_PROBLEM)).toEqual([200]);
  });

  it("knows no filter for an unknown value", () => {
    expect(problemFilter("bogus")).toBeNull();
    expect(problemFilter(undefined)).toBeNull();
  });

  it("filters to the pages the noindex and canonical rows count", () => {
    const list = [
      { statusCode: 200, cwvStatus: null, inSitemap: true, id: "a" },
      {
        statusCode: 200,
        cwvStatus: null,
        inSitemap: true,
        id: "b",
        noindexWithClicks: true,
      },
      {
        statusCode: 200,
        cwvStatus: null,
        inSitemap: true,
        id: "c",
        canonicalElsewhereWithClicks: true,
      },
    ];
    const of = (key: string) =>
      list.filter(problemFilter(key)!.matches).map((p) => p.id);

    expect(of("noindex")).toEqual(["b"]);
    expect(of("canonicalElsewhere")).toEqual(["c"]);
  });

  it("does not count a redirect whose target is listed as missing from a sitemap", () => {
    const redirect = page({
      statusCode: 301,
      inSitemap: false,
      sitemapState: "redirect-target-listed",
    });
    expect(hasProblem(redirect)).toBe(false);
    expect(
      problemTypes(
        [redirect, page({ statusCode: 301, inSitemap: false })],
        germanT,
      ).map((type) => [type.key, type.count]),
    ).toEqual([["notInSitemap", 1]]);
  });

  it("says for HTTP types how many a sitemap lists", () => {
    const types = new Map(
      problemTypes(pages, germanT).map((type) => [type.key, type]),
    );
    expect(types.get("notFound")!.secondary).toBe(
      "2 Seiten · 1 davon in einer Sitemap",
    );
    expect(types.get("serverError")!.secondary).toBe(
      "1 Seite · 1 davon in einer Sitemap",
    );
    expect(types.get("notInSitemap")!.secondary).toBe("3 Seiten");
  });

  it("hides every type without a page", () => {
    expect(problemTypes([page()], germanT)).toEqual([]);
    expect(problemTypes([], germanT)).toEqual([]);
  });
});

describe("OnPage KPI strip", () => {
  const strip = (input: Partial<Parameters<typeof onpageStrip>[0]> = {}) =>
    onpageStrip({
      t: germanT,
      trendState: "ready",
      trend: trend(),
      pagesState: "ready",
      pages,
      ...input,
    });

  it("shows five numbers in the board's order", () => {
    expect(
      strip().map((kpi) => [kpi.label, kpi.value, kpi.change, kpi.note]),
    ).toEqual([
      ["Seiten live", "120", "+10", undefined],
      ["Seiten mit Problemen", "5", null, "von 7 Seiten"],
      ["HTTP-Fehler", "4", "±0", "4xx und 5xx"],
      ["CWV gut", "71,4", null, "70 Seiten gemessen"],
      ["Sitemap-Abdeckung", "94", "−1,5 Punkte", "94 von 100"],
    ]);
    expect(strip().map((kpi) => kpi.meter ?? null)).toEqual([
      null,
      null,
      null,
      71.4,
      94,
    ]);
  });

  it("draws the live pages as a line, leaving a day without a rollup empty", () => {
    const kpis = strip({
      trend: trend({
        trend: [
          { date: "2026-11-23", pagesLive: 110 },
          { date: "2026-11-25" },
          { date: "2026-11-26", pagesLive: 120 },
        ],
      }),
    });
    expect(kpis[0]!.spark).toEqual([110, null, null, 120]);
    expect(kpis.slice(1).every((kpi) => kpi.spark === undefined)).toBe(true);
  });

  it("keeps the labels and nothing else while loading or after a failure", () => {
    for (const [state, text] of [
      ["loading", "Lädt …"],
      ["failed", "Konnte nicht geladen werden."],
    ] as const) {
      for (const kpi of strip({
        trendState: state,
        trend: null,
        pagesState: state,
        pages: null,
      })) {
        expect(kpi.value, kpi.label).toBe("—");
        expect(kpi.note, kpi.label).toBe(text);
        expect(kpi.change).toBeNull();
        expect(kpi.unit).toBeUndefined();
        expect(kpi.meter).toBeUndefined();
      }
    }
  });

  it("lets one request fail without taking the other's numbers", () => {
    const kpis = strip({ pagesState: "failed", pages: null });
    expect(kpis.map((kpi) => kpi.value)).toEqual([
      "120",
      "—",
      "4",
      "71,4",
      "94",
    ]);
    expect(
      strip({ trendState: "failed", trend: null }).map((kpi) => kpi.value),
    ).toEqual(["—", "5", "—", "—", "—"]);
  });

  it("says that there are no pages instead of counting zero of zero", () => {
    expect(strip({ pages: [] })[1]).toMatchObject({
      value: "—",
      note: "Keine Seiten erfasst.",
    });
    const empty = trend({
      trend: [],
      deltas: {},
      summary: {
        ...summary,
        pagesLive: 0,
        httpErrors: 0,
        cwvGoodPct: null,
        sitemapCoveragePct: null,
      },
    });
    expect(strip({ trend: empty })[0]).toMatchObject({
      value: "—",
      note: "Keine Seiten erfasst.",
    });
    expect(knowsOnpagePages(germanT, empty)).toBe(false);
    expect(knowsOnpagePages(germanT, trend())).toBe(true);
    expect(knowsOnpagePages(germanT, null)).toBe(false);
  });

  it("shows an unmeasured share as a dash without a meter or zero", () => {
    const unknown = trend({
      summary: {
        ...summary,
        cwvGoodPct: null,
        sitemapCoveragePct: null,
        sitemapCovered: 0,
        sitemapMissing: 0,
      },
    });
    const [, , , cwv, sitemap] = strip({ trend: unknown });
    expect(cwv).toMatchObject({ value: "—", meter: null, change: null });
    expect(cwv!.unit).toBeUndefined();
    expect(cwv!.note).toBeUndefined();
    expect(sitemap).toMatchObject({ value: "—", meter: null });
    expect(sitemap!.note).toBeUndefined();
  });
});

describe("OnPage rollup window", () => {
  it("knows when the window reaches past the 90 days of the rollup", () => {
    const end = "2026-11-30";
    expect(
      exceedsRollupLookback({ startDate: "2026-09-01", endDate: end }),
    ).toBe(false);
    expect(
      exceedsRollupLookback({ startDate: "2026-08-31", endDate: end }),
    ).toBe(true);
  });
});

describe("pages without status 200", () => {
  const stack = statusStack(
    [
      { date: "2026-11-25", cwvGoodPct: 50 },
      { date: "2026-11-26", http3xx: 3, http4xx: 2, http5xx: 1 },
      { date: "2026-11-27", cwvGoodPct: 60 },
      { date: "2026-11-29", http3xx: 0, http4xx: 0, http5xx: 0 },
      { date: "2026-11-30", cwvGoodPct: 70 },
    ],
    germanT,
  );

  it("runs from the first to the last rollup day, with gaps between", () => {
    expect(stack.categories.map((day) => [day.key, day.values])).toEqual([
      ["2026-11-26", [3, 2, 1]],
      ["2026-11-27", null],
      ["2026-11-28", null],
      ["2026-11-29", [0, 0, 0]],
    ]);
  });

  it("tells a measured zero from a day without a rollup", () => {
    expect(stack.categories[1]!.text).toBe("27. Nov.: keine Auswertung");
    expect(stack.categories[3]!.text).toBe("29. Nov.: 0 3xx, 0 4xx, 0 5xx");
  });

  it("counts the legend on the newest drawn day, table newest first", () => {
    expect(stack.latest).toEqual({ date: "2026-11-29", values: [0, 0, 0] });
    expect(stack.rows.map((day) => day.date)).toEqual([
      "2026-11-29",
      "2026-11-26",
    ]);
  });

  it("is empty without a rollup day", () => {
    expect(
      statusStack([{ date: "2026-11-30", cwvGoodPct: 1 }], germanT),
    ).toEqual({
      categories: [],
      latest: null,
      rows: [],
    });
  });
});

describe("share of pages with good vitals", () => {
  it("spans the known days and leaves the missing ones empty", () => {
    expect(
      cwvGoodLine([
        { date: "2026-11-25", http3xx: 1 },
        { date: "2026-11-26", cwvGoodPct: 60 },
        { date: "2026-11-28", cwvGoodPct: 0 },
        { date: "2026-11-30", pagesLive: 3 },
      ]),
    ).toEqual({
      startDate: "2026-11-26",
      endDate: "2026-11-28",
      points: [
        { date: "2026-11-26", value: 60 },
        { date: "2026-11-27", value: null },
        { date: "2026-11-28", value: 0 },
      ],
      rows: [
        { date: "2026-11-28", value: 0 },
        { date: "2026-11-26", value: 60 },
      ],
    });
    expect(cwvGoodLine([{ date: "2026-11-26", lcpP75: 2 }])).toBeNull();
  });
});

describe("vitals as they stand", () => {
  const row = {
    lcp: 2,
    lcpStatus: "good" as const,
    inp: null,
    inpStatus: null,
    cls: 0.2,
    clsStatus: "needs-improvement" as const,
  };

  it("takes each share from the pages that have a reading", () => {
    const vitals = cwvVitals(
      [row, { ...row, lcpStatus: "poor" }, { ...row, lcpStatus: null }],
      summary,
      germanT,
    );
    expect(vitals.map((v) => [v.name, v.share, v.p75])).toEqual([
      ["LCP", "50 % gut", "2,3 s"],
      ["INP", "—", "181 ms"],
      ["CLS", "0 % gut", "0,05"],
    ]);
    expect(vitals[0]).toMatchObject({
      good: "1",
      needsImprovement: "0",
      poor: "1",
    });
  });

  it("never shows 0 or 100 percent for nothing measured", () => {
    for (const vital of cwvVitals([], null, germanT)) {
      expect(vital.share).toBe("—");
      expect(vital.p75).toBe("—");
    }
    for (const rows of [null, [], [{ ...row, inp: null, inpStatus: null }]]) {
      const inp = cwvVitals(rows, null, germanT)[1]!;
      expect(inp).toMatchObject({
        measured: false,
        good: "—",
        needsImprovement: "—",
        poor: "—",
      });
    }
  });

  it("does not round a miss up to 100 percent", () => {
    const many = Array.from({ length: 3000 }, () => row);
    expect(
      cwvVitals([...many, { ...row, lcpStatus: "poor" }], null, germanT)[0]!
        .share,
    ).toBe("99,9 % gut");
  });
});

describe("sitemap rows", () => {
  const sitemap = (
    url: string,
    status: "ok" | "warn" | "error",
    extra = {},
  ) => ({
    cuid: `sitemap-${url}`,
    url: `https://example.com${url}`,
    discovered: 1204,
    lastRead: "2026-11-29",
    status,
    ...extra,
  });

  it("orders errors, warnings, then the rest by URL", () => {
    expect(
      sitemapRows(
        [
          sitemap("/b.xml", "ok"),
          sitemap("/z.xml", "error"),
          sitemap("/a.xml", "ok"),
          sitemap("/c.xml", "warn"),
        ],
        "example.com",
        germanT,
      ).map((row) => [row.path, row.chip, row.tone]),
    ).toEqual([
      ["/z.xml", "Fehler", "bad"],
      ["/c.xml", "Warnung", "warn"],
      ["/a.xml", "Gelesen", "ok"],
      ["/b.xml", "Gelesen", "ok"],
    ]);
  });

  it("prints no URL count for a failed fetch and no date without one", () => {
    const rows = sitemapRows(
      [
        sitemap("/error.xml", "error"),
        sitemap("/ok.xml", "ok"),
        sitemap("/zzz.xml", "ok", { discovered: 1, lastRead: "" }),
      ],
      "example.com",
      germanT,
    );
    expect(rows.map((row) => row.secondary)).toEqual([
      "Abruf fehlgeschlagen · zuletzt versucht am 29.11.",
      "1.204 URLs · gelesen am 29.11.",
      "1 URL",
    ]);
  });

  it("shows five and says of how many", () => {
    const many = Array.from({ length: 7 }, (_, n) =>
      sitemap(`/${n}.xml`, "ok"),
    );
    expect(sitemapRows(many, "example.com", germanT)).toHaveLength(5);
    expect(sitemapSubtitle(7, germanT)).toBe("5 von 7");
    expect(sitemapSubtitle(5, germanT)).toBeUndefined();
  });
});
