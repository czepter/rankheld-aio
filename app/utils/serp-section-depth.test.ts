/**
 * RANKH-134: the SERP overview's labels name no position past the depth the
 * project measures at, in German and in English.
 */
import { describe, expect, it } from "vitest";

import type {
  SerpRankBuckets,
  SerpTrendPoint,
  TrackedKeywordDto,
} from "~~/shared/types/serp-rankings";
import de from "../../i18n/locales/de";
import en from "../../i18n/locales/en";
import {
  distributionBars,
  distributionSeries,
  distributionStepLabel,
  keywordView,
  rankBucketRows,
  weeklyDistribution,
  type Translate,
} from "./serp-section";

const translator =
  (messages: typeof de | typeof en): Translate =>
  (key, named = {}) => {
    const message = key
      .split(".")
      .reduce<unknown>(
        (node, part) => (node as Record<string, unknown>)?.[part],
        messages,
      );
    if (typeof message !== "string") throw new Error(`no text for ${key}`);
    return message.replace(/\{(\w+)\}/g, (_, name: string) =>
      String(named[name]),
    );
  };
const LOCALES = { de: translator(de), en: translator(en) };

const point = (extra: Partial<SerpTrendPoint> = {}): SerpTrendPoint => ({
  date: "2026-11-30",
  trackedCount: 12,
  rankingCount: 9,
  avgPosition: 8,
  top1: 1,
  top3: 2,
  top10: 6,
  pagesTop3: 2,
  pagesTop10: 3,
  visibilityScore: 30,
  unitCount: 12,
  incompleteCount: 0,
  unknownCount: 0,
  measuredDepth: 100,
  ...extra,
});

const buckets = (extra: Partial<SerpRankBuckets> = {}): SerpRankBuckets => ({
  top1: 1,
  top2to3: 1,
  top4to10: 4,
  top11to20: 2,
  top21to50: 1,
  top51to100: 0,
  unranked: 3,
  ...extra,
});

/* What each depth may name: never a position past it. */
const EXPECTED = {
  10: {
    steps: ["1–3", "4–10"],
    bar: {
      de: "KW 49, 30.11.: Platz 1–3: 2, 4–10: 4",
      en: "W 49, 30.11.: positions 1–3: 2, 4–10: 4",
    },
    rows: ["1", "2 – 3", "4 – 10"],
    view: null,
  },
  20: {
    steps: ["1–3", "4–10", "11–20"],
    bar: {
      de: "KW 49, 30.11.: Platz 1–3: 2, 4–10: 4, 11–20: 3",
      en: "W 49, 30.11.: positions 1–3: 2, 4–10: 4, 11–20: 3",
    },
    rows: ["1", "2 – 3", "4 – 10", "11 – 20"],
    view: { de: "Rang 11–20", en: "Rank 11–20" },
  },
  30: {
    steps: ["1–3", "4–10", "11–30"],
    bar: {
      de: "KW 49, 30.11.: Platz 1–3: 2, 4–10: 4, 11–30: 3",
      en: "W 49, 30.11.: positions 1–3: 2, 4–10: 4, 11–30: 3",
    },
    rows: ["1", "2 – 3", "4 – 10", "11 – 20", "21 – 30"],
    view: { de: "Rang 11–30", en: "Rank 11–30" },
  },
  50: {
    steps: ["1–3", "4–10", "11–50"],
    bar: {
      de: "KW 49, 30.11.: Platz 1–3: 2, 4–10: 4, 11–50: 3",
      en: "W 49, 30.11.: positions 1–3: 2, 4–10: 4, 11–50: 3",
    },
    rows: ["1", "2 – 3", "4 – 10", "11 – 20", "21 – 50"],
    view: { de: "Rang 11–50", en: "Rank 11–50" },
  },
  100: {
    steps: ["1–3", "4–10", "11–100"],
    bar: {
      de: "KW 49, 30.11.: Platz 1–3: 2, 4–10: 4, 11–100: 3",
      en: "W 49, 30.11.: positions 1–3: 2, 4–10: 4, 11–100: 3",
    },
    rows: ["1", "2 – 3", "4 – 10", "11 – 20", "21 – 50", "51 – 100"],
    view: { de: "Rang 11–100", en: "Rank 11–100" },
  },
} as const;

const UNRANKED = {
  de: (depth: number) =>
    `nicht in den Top ${depth} oder an dem Tag nicht gemessen`,
  en: (depth: number) => `not in the top ${depth} or not measured that day`,
};
const LEGEND = {
  de: (step: string, count: number) => `Platz ${step} · ${count}`,
  en: (step: string, count: number) => `Position ${step} · ${count}`,
};

/* The newest bar has 2 in the top 3, 4 more in the top 10, 3 past it. */
const weeks = weeklyDistribution([point()]);

for (const [depthText, expected] of Object.entries(EXPECTED)) {
  const depth = Number(depthText);
  for (const [locale, t] of Object.entries(LOCALES) as [
    keyof typeof LOCALES,
    Translate,
  ][]) {
    describe(`depth ${depth}, ${locale}`, () => {
      it("draws only the steps the depth reaches, named up to it", () => {
        const steps = distributionSeries(depth).map((series) =>
          distributionStepLabel(t, series.key, depth),
        );
        expect(steps).toEqual(expected.steps);
      });

      it("writes the bar text and the legend up to the depth", () => {
        const [bar] = distributionBars(t, weeks, depth);
        expect(bar!.text).toBe(expected.bar[locale]);
        /* One value per drawn step: the chart pairs them by index. */
        expect(bar!.values).toHaveLength(expected.steps.length);
        const legend = distributionSeries(depth).map((series, index) =>
          LEGEND[locale](
            distributionStepLabel(t, series.key, depth),
            bar!.values![index]!,
          ),
        );
        expect(legend.at(-1)).toBe(
          LEGEND[locale](expected.steps.at(-1)!, depth === 10 ? 4 : 3),
        );
      });

      it("lists the day's positions up to the depth", () => {
        const rows = rankBucketRows(t, buckets(), depth);
        expect(rows.map((row) => row.label)).toEqual([
          ...expected.rows,
          UNRANKED[locale](depth),
        ]);
        /* Nothing is lost: every keyword of the day is in one row. */
        expect(rows.reduce((sum, row) => sum + row.count, 0)).toBe(12);
      });

      it("names the filter behind the last step up to the depth", () => {
        const view = keywordView("top100", depth);
        if (expected.view === null) {
          expect(view).toBeNull();
        } else {
          expect(view).not.toBeNull();
          expect(t("serp.keywordsPage.view.top100", { depth })).toBe(
            expected.view[locale],
          );
        }
      });

      if (depth < 100) {
        it("names no position past the depth", () => {
          const texts = [
            ...distributionSeries(depth).map((series) =>
              distributionStepLabel(t, series.key, depth),
            ),
            distributionBars(t, weeks, depth)[0]!.text,
            ...rankBucketRows(t, buckets(), depth).map((row) => row.label),
          ];
          for (const text of texts) {
            for (const number of text.match(/\d+/g) ?? []) {
              /* 49 and 30 are the week and the day of the bar. */
              if (text.includes(`${number}.`) || text.includes(` ${number},`))
                continue;
              expect(Number(number)).toBeLessThanOrEqual(depth);
            }
          }
        });
      }
    });
  }
}

describe("positions past today's depth", () => {
  it("a count past the depth goes to the last row, which names the depth", () => {
    /* The reads cut an old 45 to "not found" at depth 30 (RANKH-106); should
       it arrive in its range all the same, it is not dropped. */
    const rows = rankBucketRows(
      LOCALES.de,
      buckets({ top21to50: 0, top51to100: 1, unranked: 0 }),
      30,
    );
    expect(rows.at(-1)).toEqual({
      key: "unranked",
      label: UNRANKED.de(30),
      count: 1,
    });
  });

  it("the filter of the step counts what the step counts", () => {
    const keyword = (id: string, position: number | null) =>
      ({ id, position }) as TrackedKeywordDto;
    const list = [
      keyword("p10", 10),
      keyword("p11", 11),
      keyword("p30", 30),
      keyword("none", null),
    ];
    /* `rankingCount - top10`: every ranking keyword past 10. */
    expect(
      list.filter(keywordView("top100", 30)!.matches).map((k) => k.id),
    ).toEqual(["p11", "p30"]);
  });
});

// RANKH-169: a day whose shallowest list ended at 30 names 30 in the last row,
// in both languages, and keeps the ranges of the measurement depth.
describe("a day with a list that ended at 30 of 50", () => {
  for (const [locale, t] of Object.entries(LOCALES) as [
    keyof typeof LOCALES,
    Translate,
  ][]) {
    it(`names the checked depth in the last row (${locale})`, () => {
      const rows = rankBucketRows(t, buckets(), 50, 30);
      expect(rows.at(-1)!.label).toBe(UNRANKED[locale](30));
      expect(rows.map((row) => row.key)).toContain("top21to50");
    });

    it(`names the measurement depth when every list reached it (${locale})`, () => {
      expect(rankBucketRows(t, buckets(), 50, 50).at(-1)!.label).toBe(
        UNRANKED[locale](50),
      );
      expect(rankBucketRows(t, buckets(), 50, null).at(-1)!.label).toBe(
        UNRANKED[locale](50),
      );
    });
  }
});
