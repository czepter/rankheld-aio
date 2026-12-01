import { describe, expect, it } from "vitest";
import {
  compareSitesDay,
  summarizeCompareSites,
} from "#server/services/serp/compare-sites";
import { buildRankHistoryPoints } from "#server/services/serp/ranking-shapes";
import type { SerpFeatureItem } from "~~/shared/types/serp-rankings";

const DOMAIN = "acme.de";

const entry = (
  rank: number,
  domain: string | null,
  blockRankAbsolute: number | null = 4,
  url: string | null = domain ? `https://${domain}/` : null,
): SerpFeatureItem => ({
  type: "compare_sites",
  rank,
  domain,
  url,
  title: `Entry ${rank}`,
  blockRankAbsolute,
  rating: null,
  phone: null,
  cid: null,
});

const row = (featureItems: SerpFeatureItem[]) => ({
  features: ["compare_sites"],
  featureItems,
});

const NO_BLOCK = { features: ["people_also_ask"], featureItems: [] };

describe("compareSitesDay", () => {
  it("reads the own spot and the block's page position", () => {
    expect(
      compareSitesDay(row([entry(1, "x.de"), entry(3, "acme.de")]), DOMAIN),
    ).toEqual({ onPage: true, blockPosition: 4, ownPosition: 3 });
  });

  it("reports a block without the own domain", () => {
    expect(
      compareSitesDay(row([entry(1, "x.de", 9), entry(2, null, 5)]), DOMAIN),
    ).toEqual({ onPage: true, blockPosition: 5, ownPosition: null });
  });

  it("reports a day without a block", () => {
    expect(compareSitesDay(NO_BLOCK, DOMAIN)).toEqual({
      onPage: false,
      blockPosition: null,
      ownPosition: null,
    });
  });

  it("counts the flag without items", () => {
    expect(compareSitesDay(row([]), DOMAIN)).toEqual({
      onPage: true,
      blockPosition: null,
      ownPosition: null,
    });
  });

  it("counts items without the flag", () => {
    expect(
      compareSitesDay(
        { features: [], featureItems: [entry(2, "acme.de")] },
        DOMAIN,
      ),
    ).toEqual({ onPage: true, blockPosition: 4, ownPosition: 2 });
  });

  it("keeps an unknown page position unknown, even if another block has one", () => {
    expect(
      compareSitesDay(
        row([entry(1, "x.de", 7), entry(2, "acme.de", null)]),
        DOMAIN,
      ),
    ).toEqual({ onPage: true, blockPosition: null, ownPosition: 2 });
    expect(compareSitesDay(row([entry(1, "x.de", null)]), DOMAIN)).toEqual({
      onPage: true,
      blockPosition: null,
      ownPosition: null,
    });
  });

  it("takes the smallest of several own spots and that entry's page position", () => {
    expect(
      compareSitesDay(
        row([entry(6, "acme.de", 3), entry(2, "blog.acme.de", 8)]),
        DOMAIN,
      ),
    ).toEqual({ onPage: true, blockPosition: 8, ownPosition: 2 });
  });

  it("ignores other feature types", () => {
    expect(
      compareSitesDay(
        {
          features: ["local_pack"],
          featureItems: [{ ...entry(1, "acme.de"), type: "local_pack" }],
        },
        DOMAIN,
      ),
    ).toEqual({ onPage: false, blockPosition: null, ownPosition: null });
  });

  it.each([{}, { features: null, featureItems: "nope" }])(
    "tolerates missing or malformed columns: %j",
    (bad) => {
      expect(compareSitesDay(bad, DOMAIN)).toEqual({
        onPage: false,
        blockPosition: null,
        ownPosition: null,
      });
    },
  );
});

describe("summarizeCompareSites", () => {
  const trackedUrl = "https://www.acme.de/a/?pk_campaign=GoogleBusiness#top";
  const own = row([
    entry(5, "acme.de", 4, "https://acme.de/second"),
    entry(1, "acme.de", 4, trackedUrl),
  ]);
  const without = row([entry(1, "x.de", 6)]);

  it("counts measured, on-page and own days over the window rows", () => {
    expect(
      summarizeCompareSites([own, without, NO_BLOCK, {}], null, DOMAIN),
    ).toEqual({ measuredDays: 4, onPageDays: 2, ownDays: 1, latest: null });
  });

  it("takes latest from the latest row with the unmodified own URL", () => {
    expect(summarizeCompareSites([], own, DOMAIN).latest).toEqual({
      blockPosition: 4,
      ownPosition: 1,
      url: trackedUrl,
    });
  });

  it("has no own URL when the latest block does not hold the domain", () => {
    expect(summarizeCompareSites([own], without, DOMAIN).latest).toEqual({
      blockPosition: 6,
      ownPosition: null,
      url: null,
    });
  });

  it("has no latest when the latest measurement has no block", () => {
    expect(summarizeCompareSites([own], NO_BLOCK, DOMAIN).latest).toBeNull();
  });

  it("is all zero for a never-measured keyword", () => {
    expect(summarizeCompareSites([], undefined, DOMAIN)).toEqual({
      measuredDays: 0,
      onPageDays: 0,
      ownDays: 0,
      latest: null,
    });
  });
});

describe("buildRankHistoryPoints: similar-sites fields", () => {
  const day = (date: string, features?: ReturnType<typeof row>) => ({
    date,
    rank: null,
    items: [],
    featureCount: 0,
    compareSites: features ? compareSitesDay(features, DOMAIN) : undefined,
  });
  const base = {
    clicksByDate: new Map<string, number>(),
    trackedCompetitors: [],
    volumeByMonth: new Map<string, number>(),
  };

  it("copies the day's values onto the point", () => {
    const points = buildRankHistoryPoints({
      ...base,
      days: [
        day("2026-08-01", row([entry(3, "acme.de")])),
        day("2026-08-02", row([entry(1, "x.de")])),
        day("2026-08-03", NO_BLOCK as ReturnType<typeof row>),
      ],
    });
    expect(
      points.map((p) => [
        p.compareSitesOnPage,
        p.compareSitesBlockPosition,
        p.compareSitesOwnPosition,
        p.exactRank,
      ]),
    ).toEqual([
      [true, 4, 3, null],
      [true, 4, null, null],
      [false, null, null, null],
    ]);
  });

  it("is three nulls when the input is absent", () => {
    const [point] = buildRankHistoryPoints({
      ...base,
      days: [day("2026-08-01")],
    });
    expect(point).toMatchObject({
      compareSitesOnPage: null,
      compareSitesBlockPosition: null,
      compareSitesOwnPosition: null,
    });
  });

  it("trims lead-in days together with their block values", () => {
    const points = buildRankHistoryPoints({
      ...base,
      days: [
        day("2026-08-01", row([entry(1, "acme.de")])),
        day("2026-08-02", row([entry(2, "acme.de")])),
      ],
      fromDate: "2026-08-02",
    });
    expect(points.map((p) => p.compareSitesOwnPosition)).toEqual([2]);
  });
});
