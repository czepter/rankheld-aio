import { describe, expect, it } from "vitest";
import type { RankHistoryPoint } from "~~/shared/types/serp-rankings";
import {
  adjacentMeasuredDate,
  buildCompareSitesTrack,
  compareSitesDisplayLink,
  compareSitesPlacement,
  compareSitesTile,
  type CompareSitesMeasuredSlot,
} from "../serp-compare-sites";

describe("compareSitesPlacement", () => {
  it("says there is no block", () => {
    expect(compareSitesPlacement(null)).toEqual({
      key: "serp.compareSites.notPresent",
      params: {},
    });
  });

  it("keeps block page position and own spot as two values", () => {
    expect(compareSitesPlacement({ blockPosition: 4, ownPosition: 1 })).toEqual(
      { key: "serp.compareSites.latest", params: { block: 4, own: 1 } },
    );
  });

  it("says we are not in the block", () => {
    expect(
      compareSitesPlacement({ blockPosition: 5, ownPosition: null }),
    ).toEqual({
      key: "serp.compareSites.latestAbsent",
      params: { block: 5 },
    });
  });

  it("never invents an unknown block position", () => {
    expect(
      compareSitesPlacement({ blockPosition: null, ownPosition: 2 }),
    ).toEqual({
      key: "serp.compareSites.latestUnknownBlock",
      params: { own: 2 },
    });
    expect(
      compareSitesPlacement({ blockPosition: null, ownPosition: null }),
    ).toEqual({
      key: "serp.compareSites.latestAbsentUnknownBlock",
      params: {},
    });
  });
});

describe("compareSitesTile", () => {
  const latest = {
    blockPosition: 4,
    ownPosition: 4,
    url: "https://acme.de/x?pk_campaign=GoogleBusiness",
  };
  const summary = { measuredDays: 14, onPageDays: 14, ownDays: 14, latest };

  it("shows the period and the latest placement", () => {
    expect(compareSitesTile(summary)).toEqual({
      period: {
        key: "serp.compareSites.daysOwned",
        params: { x: 14, y: 14 },
      },
      placement: {
        key: "serp.compareSites.latest",
        params: { block: 4, own: 4 },
      },
      link: { href: latest.url, label: "acme.de/x" },
    });
  });

  it("says no block when measured days exist without a latest block", () => {
    const tile = compareSitesTile({
      measuredDays: 32,
      onPageDays: 0,
      ownDays: 0,
      latest: null,
    });
    expect(tile.period?.params).toEqual({ x: 0, y: 32 });
    expect(tile.placement?.key).toBe("serp.compareSites.notPresent");
    expect(tile.link).toBeNull();
  });

  it("shows neither line for a never-measured keyword", () => {
    expect(
      compareSitesTile({
        measuredDays: 0,
        onPageDays: 0,
        ownDays: 0,
        latest: null,
      }),
    ).toEqual({ period: null, placement: null, link: null });
  });

  it("shows only the true latest placement for an empty window", () => {
    const tile = compareSitesTile({ ...summary, measuredDays: 0 });
    expect(tile.period).toBeNull();
    expect(tile.placement?.key).toBe("serp.compareSites.latest");
  });

  it("has no link without an own spot", () => {
    const tile = compareSitesTile({
      ...summary,
      latest: { ...latest, ownPosition: null },
    });
    expect(tile.link).toBeNull();
    expect(tile.placement?.key).toBe("serp.compareSites.latestAbsent");
  });
});

describe("compareSitesDisplayLink", () => {
  it("strips query and fragment from the label and keeps the href as stored", () => {
    const stored =
      "https://www.atelier.example/hochzeit/?pk_campaign=GoogleBusiness#top";
    expect(compareSitesDisplayLink(stored)).toEqual({
      href: stored,
      label: "www.atelier.example/hochzeit/",
    });
  });

  it.each([
    "https://acme.de/über-uns/hochzeit-thüringen/?pk_campaign=GoogleBusiness#oben",
    "https://acme.de/%C3%BCber-uns/hochzeit-th%C3%BCringen/?pk_campaign=GoogleBusiness#oben",
  ])("shows an umlaut path readably and keeps the href: %s", (stored) => {
    expect(compareSitesDisplayLink(stored)).toEqual({
      href: stored,
      label: "acme.de/über-uns/hochzeit-thüringen/",
    });
  });

  it("keeps the path encoded when it holds a malformed escape", () => {
    // %E4 alone is a Latin-1 "ä", not valid UTF-8: decodeURI throws on it.
    const stored = "https://acme.de/th%E4ringen/%C3%BC?pk_campaign=x#top";
    expect(compareSitesDisplayLink(stored)).toEqual({
      href: stored,
      label: "acme.de/th%E4ringen/%C3%BC",
    });
  });

  it("does not decode an escaped ? or # into the label", () => {
    const stored = "https://acme.de/a%3Fb=1/c%23d?e=1#f";
    expect(compareSitesDisplayLink(stored)).toEqual({
      href: stored,
      label: "acme.de/a%3Fb=1/c%23d",
    });
  });

  it("does not normalise the href", () => {
    expect(compareSitesDisplayLink("HTTP://Acme.de")?.href).toBe(
      "HTTP://Acme.de",
    );
  });

  it.each([
    null,
    "",
    "not a url",
    "/goto?url=abc",
    "javascript:alert(1)",
    "data:text/html,hi",
    "ftp://acme.de/",
    "https://google.com/goto?url=CAES",
    "https://www.google.de/url?q=https://acme.de",
    "https://google.co.uk/url?q=x",
  ])("is null for %s", (url) => {
    expect(compareSitesDisplayLink(url)).toBeNull();
  });

  it("keeps look-alike hosts and other Google paths", () => {
    expect(
      compareSitesDisplayLink("https://google.example.com/url")?.label,
    ).toBe("google.example.com/url");
    expect(compareSitesDisplayLink("https://google.com/maps")?.label).toBe(
      "google.com/maps",
    );
  });
});

const point = (
  date: string,
  exactRank: number | null,
  onPage: boolean | null,
  own: number | null = null,
  block: number | null = onPage ? 4 : null,
): RankHistoryPoint => ({
  date,
  exactRank,
  gscClicks: null,
  competitorsPresent: null,
  serpMovement: null,
  featureCount: null,
  searchVolume: null,
  avgRankRolling: null,
  bestRankRolling: null,
  worstRankRolling: null,
  rankRangeRolling: null,
  rankUnknown: false,
  checkedDepth: 100,
  compareSitesOnPage: onPage,
  compareSitesBlockPosition: block,
  compareSitesOwnPosition: own,
});

describe("buildCompareSitesTrack", () => {
  const slots = buildCompareSitesTrack([
    // Out of order on purpose; the leading and trailing nulls are trimmed.
    point("2026-02-26", 5, null),
    point("2026-03-02", 6, true, 8),
    point("2026-02-27", 3, false),
    point("2026-02-28", null, true, 1),
    point("2026-03-04", null, true),
    point("2026-03-05", null, false),
    point("2026-03-06", 7, null),
  ]);
  const measured = slots.filter(
    (slot): slot is CompareSitesMeasuredSlot => slot.measured,
  );

  it("has one slot per calendar day from first to last measured day", () => {
    expect(slots.map((s) => [s.date, s.measured])).toEqual([
      ["2026-02-27", true],
      ["2026-02-28", true],
      ["2026-03-01", false],
      ["2026-03-02", true],
      ["2026-03-03", false],
      ["2026-03-04", true],
      ["2026-03-05", true],
    ]);
  });

  it("tells the three visual states apart", () => {
    expect(measured.map((s) => s.state)).toEqual([
      "absent",
      "own",
      "own",
      "without",
      "absent",
    ]);
  });

  it("classifies all four presences", () => {
    expect(measured.map((s) => s.presence)).toEqual([
      "organic",
      "block",
      "both",
      "none",
      "none",
    ]);
    expect(measured.map((s) => s.presenceText)).toEqual([
      { key: "serp.compareSites.track.presence.organic", params: { rank: 3 } },
      { key: "serp.compareSites.inBlock", params: {} },
      { key: "serp.compareSites.track.presence.both", params: { rank: 6 } },
      { key: "serp.compareSites.track.presence.none", params: {} },
      { key: "serp.compareSites.track.presence.none", params: {} },
    ]);
  });

  it("words each day's placement", () => {
    expect(measured.map((s) => s.placement.key)).toEqual([
      "serp.compareSites.notPresent",
      "serp.compareSites.latest",
      "serp.compareSites.latest",
      "serp.compareSites.latestAbsent",
      "serp.compareSites.notPresent",
    ]);
    expect(measured[1]?.placement.params).toEqual({ block: 4, own: 1 });
  });

  it("is empty without a measured point", () => {
    expect(buildCompareSitesTrack([])).toEqual([]);
    expect(buildCompareSitesTrack([point("2026-03-01", 4, null)])).toEqual([]);
  });

  it("moves between measured days, skipping gaps and stopping at the ends", () => {
    expect(adjacentMeasuredDate(slots, "2026-02-28", 1)).toBe("2026-03-02");
    expect(adjacentMeasuredDate(slots, "2026-03-04", -1)).toBe("2026-03-02");
    expect(adjacentMeasuredDate(slots, "2026-02-27", -1)).toBe("2026-02-27");
    expect(adjacentMeasuredDate(slots, "2026-03-05", 1)).toBe("2026-03-05");
  });
});

describe("an early-ending list in the track", () => {
  const slot = (checkedDepth: number | null, rankUnknown = true) =>
    buildCompareSitesTrack([
      {
        date: "2026-12-01",
        exactRank: null,
        rankUnknown,
        checkedDepth,
        compareSitesOnPage: false,
        compareSitesOwnPosition: null,
      } as RankHistoryPoint,
    ])[0];

  it("does not claim the page is not ranking", () => {
    expect(slot(30)).toMatchObject({
      presenceText: {
        key: "serp.compareSites.track.presence.unknown",
        params: { depth: 30 },
      },
    });
    expect(slot(null)).toMatchObject({
      presenceText: {
        key: "serp.compareSites.track.presence.unknownNoDepth",
      },
    });
    expect(slot(100, false)).toMatchObject({
      presenceText: { key: "serp.compareSites.track.presence.none" },
    });
  });
});
