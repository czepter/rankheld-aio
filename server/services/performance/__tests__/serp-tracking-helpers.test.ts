import { describe, expect, it } from "vitest";

import {
  bestDeviceOf,
  bestPositionOf,
  groupTrackedMarkets,
  marketsByQuery,
  toSerp,
  trendOf,
} from "../serp-tracking-helpers";
import { tracked } from "#server/test/serp-tracking-fixtures";

describe("groupTrackedMarkets", () => {
  it("puts desktop and mobile of one keyword and market into one row", () => {
    const markets = groupTrackedMarkets([
      tracked("Foto Jena", "desktop", 6),
      tracked("foto jena", "mobile", 8),
    ]);

    expect(markets).toHaveLength(1);
    expect(markets[0]).toMatchObject({
      normalizedKeyword: "foto jena",
      desktop: { position: 6 },
      mobile: { position: 8 },
    });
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

describe("bestPositionOf and bestDeviceOf", () => {
  it("takes the better device, desktop on a tie", () => {
    const [market] = groupTrackedMarkets([
      tracked("a", "desktop", 9),
      tracked("a", "mobile", 7),
    ]);
    expect(bestPositionOf(market!)).toBe(7);
    expect(bestDeviceOf(market!)?.device).toBe("mobile");

    const [tie] = groupTrackedMarkets([
      tracked("b", "desktop", 7),
      tracked("b", "mobile", 7),
    ]);
    expect(bestDeviceOf(tie!)?.device).toBe("desktop");
  });

  it("ignores a device that does not rank", () => {
    const [market] = groupTrackedMarkets([
      tracked("a", "desktop", null),
      tracked("a", "mobile", 12),
    ]);
    expect(bestPositionOf(market!)).toBe(12);
  });
});

describe("toSerp", () => {
  it("reports an untracked device as null and the ranking URL of the better one", () => {
    const [market] = groupTrackedMarkets([tracked("a", "desktop", 5)]);

    expect(toSerp(market!)).toEqual({
      desktop: {
        trackedKeywordId: "a-desktop",
        position: 5,
        previousPosition: 6,
        change: 1,
        pending: false,
      },
      mobile: null,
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
  it("prefers the market measured last, then the one on more devices", () => {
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
      tracked("bar", "mobile", 6, { locationCode: 2 }),
    ]);
    expect(marketsByQuery(same).get("bar")?.locationCode).toBe(2);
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
