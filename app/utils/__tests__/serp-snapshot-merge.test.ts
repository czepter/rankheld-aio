import { describe, expect, it } from "vitest";
import { mergeSnapshotRows, ownRowIndex } from "../serp-snapshot-merge";
import type { SerpFeatureItem, SerpResultItem } from "~~/shared/types/serp-rankings";

function organic(rank: number, rankAbsolute: number | null, url = `https://x.example/${rank}`): SerpResultItem {
  return { rank, url, domain: "x.example", title: `Result ${rank}`, rankAbsolute };
}

function feature(
  type: SerpFeatureItem["type"],
  rank: number,
  blockRankAbsolute: number | null,
  url = `https://feature.example/${type}-${rank}`,
): SerpFeatureItem {
  return { type, rank, domain: "feature.example", url, title: `${type} ${rank}`, blockRankAbsolute };
}

describe("mergeSnapshotRows", () => {
  it("interleaves a feature block at its real page position, above the organic result it precedes", () => {
    const rows = mergeSnapshotRows({
      items: [organic(1, 1), organic(2, 2)],
      featureItems: [feature("ai_overview", 1, 1)],
    });

    expect(rows.map((r) => (r.kind === "feature" ? `feature:${r.feature.type}` : `organic:${r.item.rank}`))).toEqual(
      ["feature:ai_overview", "organic:1", "organic:2"],
    );
  });

  it("keeps every item of one block together at the block's position instead of scattering by item index", () => {
    const rows = mergeSnapshotRows({
      items: [organic(1, 1), organic(2, 2), organic(3, 3)],
      // Three local-pack listings, block-internal ranks 1/2/3, but the whole
      // block sits at absolute page position 2 — they must stay grouped
      // there, not spread across organic results 1, 2 and 3.
      featureItems: [
        feature("local_pack", 1, 2, "https://a.example"),
        feature("local_pack", 2, 2, "https://b.example"),
        feature("local_pack", 3, 2, "https://c.example"),
      ],
    });

    const kinds = rows.map((r) => (r.kind === "feature" ? "feature" : `organic:${r.item.rank}`));
    expect(kinds).toEqual(["organic:1", "feature", "feature", "feature", "organic:2", "organic:3"]);
  });

  it("groups features with unknown blockRankAbsolute above the whole list rather than guessing from the block-internal rank", () => {
    const rows = mergeSnapshotRows({
      items: [organic(1, 1)],
      // rank=1 would, under the old block-internal-rank heuristic, tie right
      // above organic result 1. blockRankAbsolute is null (row measured
      // before it was captured) so it must NOT claim that position.
      featureItems: [feature("images", 1, null)],
    });

    expect(rows[0]!.kind).toBe("feature");
    expect(rows.map((r) => (r.kind === "feature" ? "feature" : `organic:${r.item.rank}`))).toEqual([
      "feature",
      "organic:1",
    ]);
  });

  it("falls back to the organic-only rank when rankAbsolute is unavailable", () => {
    const rows = mergeSnapshotRows({
      items: [organic(1, null), organic(2, null)],
      featureItems: [],
    });
    expect(rows.map((r) => (r.kind === "organic" ? r.item.rank : null))).toEqual([1, 2]);
  });

  it("gives every row a distinct key even when several feature rows share the null-blockRankAbsolute sentinel sort value", () => {
    // This is the common case, not an edge case: blockRankAbsolute is null
    // on ALL data captured before it existed, so every feature row sorts at
    // the same sentinel value. A key derived from `sort` alone (e.g.
    // `${kind}-${sort}`) would collide across every one of these rows.
    const rows = mergeSnapshotRows({
      items: [organic(1, 1)],
      featureItems: [
        feature("ai_overview", 1, null, "https://ai.example/1"),
        feature("people_also_ask", 1, null, "https://paa.example/q1"),
        feature("people_also_ask", 2, null, "https://paa.example/q2"),
        feature("people_also_ask", 3, null, "https://paa.example/q3"),
        feature("people_also_ask", 4, null, "https://paa.example/q4"),
      ],
    });

    // Confirm the premise: all five feature rows do tie on `sort`.
    const featureSorts = new Set(rows.filter((r) => r.kind === "feature").map((r) => r.sort));
    expect(featureSorts.size).toBe(1);

    const keys = rows.map((r) => r.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("keeps keys distinct even when two feature rows share the exact same url", () => {
    const rows = mergeSnapshotRows({
      items: [],
      featureItems: [
        feature("ai_overview", 1, null, "https://same.example/a"),
        feature("ai_overview", 2, null, "https://same.example/a"),
      ],
    });
    const keys = rows.map((r) => r.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("ownRowIndex", () => {
  const isOwnDomain = (domain: string | null | undefined) => domain === "own.example";

  it("returns -1 when the own domain doesn't appear", () => {
    const rows = mergeSnapshotRows({ items: [organic(1, 1)], featureItems: [] });
    expect(ownRowIndex(rows, isOwnDomain)).toBe(-1);
  });

  it("finds the own row's real merged index, which desyncs from its organic-only rank once feature blocks precede it", () => {
    // ownRank is organic-only and stays a comfortable 5 — well inside any
    // reasonable window by itself. But an AI overview, a 4-question PAA
    // block and a 3-listing local pack all sort ahead of it in the
    // interleaved list, so its real merged index is 12: outside a 10-row
    // window. A windowing check based on ownRank alone (`ownRank >
    // VISIBLE_LIMIT`) would say "visible" here; this is exactly the bug
    // report's scenario (own result hidden but the jump affordance never
    // rendering because the old check never saw it as hidden).
    const own: SerpResultItem = {
      rank: 5,
      url: "https://own.example/page",
      domain: "own.example",
      title: "Own result",
      rankAbsolute: 8,
    };
    const items: SerpResultItem[] = [
      organic(1, 1),
      organic(2, 2),
      organic(3, 6),
      organic(4, 7),
      own,
    ];
    const featureItems: SerpFeatureItem[] = [
      feature("ai_overview", 1, 1, "https://ai.example/1"),
      feature("people_also_ask", 1, 3, "https://paa.example/1"),
      feature("people_also_ask", 2, 3, "https://paa.example/2"),
      feature("people_also_ask", 3, 3, "https://paa.example/3"),
      feature("people_also_ask", 4, 3, "https://paa.example/4"),
      feature("local_pack", 1, 4, "https://lp.example/1"),
      feature("local_pack", 2, 4, "https://lp.example/2"),
      feature("local_pack", 3, 4, "https://lp.example/3"),
    ];

    const rows = mergeSnapshotRows({ items, featureItems });
    const index = ownRowIndex(rows, isOwnDomain);

    // ai_overview, organic1, organic2, paa x4, local_pack x3, organic3, organic4, own
    expect(index).toBe(12);

    const VISIBLE_LIMIT = 10;
    // The correct check: hidden because the real merged index is outside the window.
    expect(index >= VISIBLE_LIMIT).toBe(true);
    // The bug this replaces: ownRank alone says "within the first 10", so a
    // check of `ownRank > VISIBLE_LIMIT` would (wrongly) report NOT hidden.
    expect(own.rank > VISIBLE_LIMIT).toBe(false);
  });
});
