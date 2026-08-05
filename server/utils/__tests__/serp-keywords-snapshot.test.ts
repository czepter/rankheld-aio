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
});
