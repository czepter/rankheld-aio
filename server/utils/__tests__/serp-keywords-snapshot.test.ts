import { describe, expect, it } from "vitest";
// Repointed (sub-project 5, workers-onto-service-layer): serp-keywords.ts is
// retired — buildSnapshotFromRanking moved unchanged to
// server/services/serp/ranking-shapes.ts as part of sub-project 4.
import { buildSnapshotFromRanking } from "../../services/serp/ranking-shapes";

describe("buildSnapshotFromRanking", () => {
  it("marks the own rank and passes through items/features", () => {
    const snapshot = buildSnapshotFromRanking(
      {
        date: "2026-07-18",
        items: [
          { rank: 1, url: "https://x.de", domain: "x.de", title: "X" },
          { rank: 4, url: "https://acme.de/a", domain: "acme.de", title: "A" },
        ],
        features: ["people_also_ask"],
        fetchedAt: new Date("2026-07-18T06:00:00.000Z"),
      },
      "acme.de",
    );

    expect(snapshot.ownRank).toBe(4);
    expect(snapshot.ownDomain).toBe("acme.de");
    expect(snapshot.items).toHaveLength(2);
    expect(snapshot.features).toEqual(["people_also_ask"]);
    // measuredAt is the day the SERP represents (date), not when the row was
    // last fetched/reprocessed (fetchedAt) — see the test below for why that
    // distinction matters.
    expect(snapshot.measuredAt).toBe("2026-07-18");
  });

  it("dates the snapshot by the day it represents, not when it was fetched", () => {
    const snapshot = buildSnapshotFromRanking(
      {
        date: "2026-08-02",
        items: [],
        features: [],
        featureItems: [],
        // reprocessed today — fetchedAt is deliberately a different day
        fetchedAt: new Date("2026-08-04T09:00:00.000Z"),
      },
      "example.com",
      {
        date: "2026-08-01",
        items: [],
        fetchedAt: new Date("2026-08-04T09:00:00.000Z"),
      },
    );

    expect(snapshot.measuredAt).toBe("2026-08-02");
    expect(snapshot.previousMeasuredAt).toBe("2026-08-01");
  });

  describe("SERP metadata, restoredFromWeb and ads", () => {
    const base = {
      date: "2026-07-18",
      items: [],
      features: ["people_also_ask"],
      featureItems: [],
      fetchedAt: new Date("2026-07-18T06:00:00.000Z"),
    };

    it("defaults every new field when the row predates them", () => {
      const snapshot = buildSnapshotFromRanking(base, "acme.de");
      expect(snapshot).toMatchObject({
        seResultsCount: null,
        checkUrl: null,
        spellCorrection: null,
        refinementChips: [],
        restoredFromWeb: false,
        adsPresent: false,
      });
    });

    it("carries the stored SERP metadata and the measurement flag", () => {
      const snapshot = buildSnapshotFromRanking(
        {
          ...base,
          seResultsCount: 123456,
          checkUrl: "https://www.google.de/search?q=x",
          spellCorrection: "hochzeit",
          refinementChips: ["a", "b"],
        },
        "acme.de",
        null,
        { restoredFromWeb: true },
      );
      expect(snapshot.seResultsCount).toBe(123456);
      expect(snapshot.checkUrl).toBe("https://www.google.de/search?q=x");
      expect(snapshot.spellCorrection).toBe("hochzeit");
      expect(snapshot.refinementChips).toEqual(["a", "b"]);
      expect(snapshot.restoredFromWeb).toBe(true);
    });

    it("adsPresent from the paid feature", () => {
      const snapshot = buildSnapshotFromRanking(
        { ...base, features: ["paid"] },
        "acme.de",
      );
      expect(snapshot.adsPresent).toBe(true);
      expect(snapshot.features).toEqual(["paid"]);
    });

    it("falls back to item_types and adds paid to features on older rows", () => {
      const snapshot = buildSnapshotFromRanking(
        { ...base, itemTypes: ["organic", "paid"] },
        "acme.de",
      );
      expect(snapshot.adsPresent).toBe(true);
      expect(snapshot.features).toEqual(["people_also_ask", "paid"]);
    });
  });

  describe("own profiles", () => {
    const row = {
      date: "2026-07-18",
      items: [
        { rank: 1, url: "https://x.de", domain: "x.de", title: "X" },
        {
          rank: 3,
          url: "https://www.instagram.com/brand/p/abc",
          domain: "instagram.com",
          title: "IG",
        },
        {
          rank: 5,
          url: "https://www.instagram.com/brand2",
          domain: "instagram.com",
          title: "Other IG",
        },
      ],
      features: [],
      fetchedAt: new Date("2026-07-18T06:00:00.000Z"),
    };

    it("labels matching organic items and leaves ownRank on the website", () => {
      const snapshot = buildSnapshotFromRanking(row, "acme.de", null, {
        ownProfiles: ["instagram.com/brand"],
      });
      expect(snapshot.items[0]!.ownProfile).toBeUndefined();
      expect(snapshot.items[1]!.ownProfile).toEqual({ label: "Instagram" });
      expect(snapshot.items[2]!.ownProfile).toBeUndefined();
      expect(snapshot.ownRank).toBeNull();
    });

    it("keeps the website rank when a profile also ranks", () => {
      const snapshot = buildSnapshotFromRanking(
        {
          ...row,
          items: [
            ...row.items,
            { rank: 8, url: "https://acme.de/", domain: "acme.de", title: "A" },
          ],
        },
        "acme.de",
        null,
        { ownProfiles: ["instagram.com/brand"] },
      );
      expect(snapshot.ownRank).toBe(8);
    });
  });
});
