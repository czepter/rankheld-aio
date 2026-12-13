import { describe, expect, it } from "vitest";

import { indexLandingTotals } from "../landing-values";
import {
  filterOptions,
  filterSerpOpportunities,
  marketsInBand,
  scoreMarkets,
  sortSerpOpportunities,
} from "../serp-opportunities-helpers";
import { groupTrackedMarkets } from "../serp-tracking-helpers";
import { tracked } from "#server/test/serp-tracking-fixtures";

const markets = groupTrackedMarkets([
  tracked("high volume", "desktop", 5, { searchVolume: 2400 }),
  tracked("high volume", "mobile", 9, { searchVolume: 2400 }),
  tracked("low volume", "desktop", 18, { searchVolume: 100 }),
  tracked("top three", "desktop", 2, { searchVolume: 9000 }),
  tracked("far away", "desktop", 40, { searchVolume: 9000 }),
  tracked("only mobile", "mobile", 4, {
    searchVolume: null,
    locationCode: 2840,
    locationName: "New York",
    groupId: "g1",
    groupName: "Marke",
  }),
]);

describe("marketsInBand", () => {
  it("keeps the keywords whose better position is 4 to 20", () => {
    expect(marketsInBand(markets).map((market) => market.keyword)).toEqual([
      "high volume",
      "low volume",
      "only mobile",
    ]);
  });

  it("counts the better device: mobile on 4 brings a keyword in whose desktop is 30", () => {
    const [market] = groupTrackedMarkets([
      tracked("x", "desktop", 30),
      tracked("x", "mobile", 4),
    ]);
    expect(marketsInBand([market!])).toHaveLength(1);
  });
});

describe("scoreMarkets", () => {
  const band = marketsInBand(markets);

  it("scores without analytics from volume and position, with the weights 70 and 30", () => {
    const rows = scoreMarkets(band, {
      values: null,
      analyticsConnected: false,
    });
    const high = rows.find((row) => row.keyword === "high volume")!;
    const low = rows.find((row) => row.keyword === "low volume")!;

    expect(high.score).toBeGreaterThan(low.score);
    expect(high.bestPosition).toBe(5);
    expect(high.demand).toMatchObject({ raw: 2400, weight: 0.7 });
    expect(high.reachability.raw).toBeCloseTo(16 / 17, 3);
    expect(high.value).toMatchObject({ raw: null, weight: 0, basis: null });
    expect(high.valueMissingReason).toBe("analytics_not_connected");
  });

  it("reads the value of the ranking page from the analytics window", () => {
    const values = indexLandingTotals(
      [
        {
          host: "x.test",
          landingPath: "/a",
          sessions: 50,
          engagedSessions: 30,
          keyEvents: 7,
        },
      ] as never,
      true,
    );
    const rows = scoreMarkets(band, { values, analyticsConnected: true });
    const high = rows.find((row) => row.keyword === "high volume")!;

    expect(high.value).toMatchObject({ raw: 7, basis: "key_events" });
    expect(high.demand.weight).toBe(0.5);
    expect(high.valueMissing).toBe(false);
  });

  it("counts a keyword without search volume as no demand", () => {
    const rows = scoreMarkets(band, { values: null, analyticsConnected: true });
    const none = rows.find((row) => row.keyword === "only mobile")!;

    expect(none.searchVolume).toBeNull();
    expect(none.demand.percentile).toBe(round(1 / 6));
    expect(none.valueMissingReason).toBe("no_analytics_data");
  });
});

const round = (value: number) => Math.round(value * 10000) / 10000;

describe("sortSerpOpportunities and filterSerpOpportunities", () => {
  const rows = scoreMarkets(marketsInBand(markets), {
    values: null,
    analyticsConnected: false,
  });

  it("sorts by score, volume or position, ties by volume and key", () => {
    expect(
      sortSerpOpportunities(rows, "volume").map((row) => row.keyword),
    ).toEqual(["high volume", "low volume", "only mobile"]);
    expect(
      sortSerpOpportunities(rows, "position").map((row) => row.bestPosition),
    ).toEqual([4, 5, 18]);
    const byScore = sortSerpOpportunities(rows, "score");
    expect(byScore.map((row) => row.score)).toEqual(
      [...byScore.map((row) => row.score)].sort((a, b) => b - a),
    );
  });

  it("filters by device, location and group after scoring", () => {
    expect(
      filterSerpOpportunities(rows, { device: "mobile" }).map(
        (row) => row.keyword,
      ),
    ).toEqual(["high volume", "only mobile"]);
    expect(
      filterSerpOpportunities(rows, { location: 2840 }).map(
        (row) => row.keyword,
      ),
    ).toEqual(["only mobile"]);
    expect(filterSerpOpportunities(rows, { group: "g1" })).toHaveLength(1);
    expect(filterSerpOpportunities(rows, {})).toHaveLength(3);
  });

  it("lists the markets and groups of the band once for the filters", () => {
    expect(filterOptions(rows)).toEqual({
      locations: [
        { code: 2276, name: "Jena" },
        { code: 2840, name: "New York" },
      ],
      groups: [{ id: "g1", name: "Marke" }],
    });
  });
});
