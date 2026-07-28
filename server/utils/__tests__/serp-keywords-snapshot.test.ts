import { describe, expect, it } from "vitest";
// Repointed (sub-project 5, workers-onto-service-layer): serp-keywords.ts is
// retired — buildSnapshotFromRanking moved unchanged to
// server/services/serp/ranking-shapes.ts as part of sub-project 4.
import { buildSnapshotFromRanking } from "../../services/serp/ranking-shapes";

describe("buildSnapshotFromRanking", () => {
  it("marks the own rank and passes through items/features", () => {
    const snapshot = buildSnapshotFromRanking(
      {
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
    expect(snapshot.measuredAt).toBe("2026-07-18T06:00:00.000Z");
  });
});
