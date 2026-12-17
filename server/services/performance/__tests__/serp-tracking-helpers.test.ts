import { describe, expect, it } from "vitest";

import {
  bestPositionOf,
  groupTrackedMarkets,
  marketsByQuery,
  toSerp,
  trendOf,
} from "../serp-tracking-helpers";
import { tracked } from "#server/test/serp-tracking-fixtures";

describe("groupTrackedMarkets", () => {
  it("builds the market from the desktop tracking and leaves mobile out", () => {
    const markets = groupTrackedMarkets([
      tracked("Foto Jena", "desktop", 6),
      tracked("foto jena", "mobile", 8),
    ]);

    expect(markets).toHaveLength(1);
    expect(markets[0]).toMatchObject({
      normalizedKeyword: "foto jena",
      desktop: { position: 6 },
    });
    expect(markets[0]).not.toHaveProperty("mobile");
  });

  it("ignores a keyword that is only tracked on mobile", () => {
    expect(groupTrackedMarkets([tracked("foto", "mobile", 8)])).toEqual([]);
  });

  it("keeps the same text in two locations apart", () => {
    const markets = groupTrackedMarkets([
      tracked("foto", "desktop", 6),
      tracked("foto", "desktop", 9, { locationCode: 2840 }),
    ]);

    expect(markets).toHaveLength(2);
  });

  it("leaves paused trackings out", () => {
    expect(
      groupTrackedMarkets([tracked("foto", "desktop", 6, { active: false })]),
    ).toEqual([]);
  });
});

describe("bestPositionOf", () => {
  it("is the desktop position, whatever a mobile tracking says", () => {
    const [market] = groupTrackedMarkets([
      tracked("a", "desktop", 9),
      tracked("a", "mobile", 7),
    ]);
    expect(bestPositionOf(market!)).toBe(9);
  });

  it("is null while desktop does not rank", () => {
    const [market] = groupTrackedMarkets([
      tracked("a", "desktop", null),
      tracked("a", "mobile", 12),
    ]);
    expect(bestPositionOf(market!)).toBeNull();
  });
});

describe("toSerp", () => {
  it("reports the desktop tracking and its ranking URL", () => {
    const [market] = groupTrackedMarkets([tracked("a", "desktop", 5)]);

    expect(toSerp(market!)).toEqual({
      desktop: {
        trackedKeywordId: "a-desktop",
        position: 5,
        previousPosition: 6,
        change: 1,
        pending: false,
      },
      searchVolume: 880,
      rankingUrl: "https://x.test/a",
      fetchFrequency: "high",
      lastMeasuredAt: "2026-12-10T05:00:00.000Z",
    });
  });

  it("has no ranking URL while nothing ranks", () => {
    const [market] = groupTrackedMarkets([tracked("a", "desktop", null)]);
    expect(toSerp(market!)).toMatchObject({
      rankingUrl: null,
      lastMeasuredAt: null,
    });
    expect(toSerp(market!).desktop?.pending).toBe(true);
  });
});

describe("marketsByQuery", () => {
  it("prefers the market measured last, then the first", () => {
    const markets = groupTrackedMarkets([
      tracked("foto", "desktop", 6, {
        locationCode: 1,
        lastMeasuredAt: "2026-12-01T00:00:00.000Z",
      }),
      tracked("foto", "desktop", 7, {
        locationCode: 2,
        lastMeasuredAt: "2026-12-09T00:00:00.000Z",
      }),
    ]);

    expect(marketsByQuery(markets).get("foto")?.locationCode).toBe(2);

    const same = groupTrackedMarkets([
      tracked("bar", "desktop", 6, { locationCode: 1 }),
      tracked("bar", "desktop", 6, { locationCode: 2 }),
    ]);
    expect(marketsByQuery(same).get("bar")?.locationCode).toBe(1);
  });
});

describe("trendOf", () => {
  it("returns the measured days since the date, oldest first, with unranked days as null", () => {
    expect(
      trendOf(
        [
          { date: "2026-12-09", rank: 5 },
          { date: "2026-12-05", rank: null },
          { date: "2026-12-01", rank: 8 },
          { date: "2026-10-01", rank: 20 },
        ],
        "2026-11-12",
      ),
    ).toEqual([8, null, 5]);
  });
});
