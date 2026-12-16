import { describe, expect, it } from "vitest";

import { buildOwnOptions, selectRivals } from "../candidates";

type Candidate = Parameters<typeof selectRivals>[0][number];

const item = (rank: number, over: Partial<Candidate> = {}): Candidate => ({
  rank,
  url: `https://seite-${rank}.example/`,
  tracked: null,
  aggregator: false,
  directory: false,
  own: false,
  ...over,
});

describe("selectRivals", () => {
  it("takes the two best-ranked pages of tracked competitors first", () => {
    const items = [
      item(1),
      item(3, { tracked: { label: "A" } }),
      item(5, { tracked: { label: null } }),
      item(7, { tracked: { label: "B" } }),
    ];
    expect(selectRivals(items)).toEqual([
      "https://seite-3.example/",
      "https://seite-5.example/",
    ]);
  });

  it("allows two pages of one competitor", () => {
    const items = [
      item(2, { url: "https://a.example/eins", tracked: { label: "A" } }),
      item(4, { url: "https://a.example/zwei", tracked: { label: "A" } }),
    ];
    expect(selectRivals(items)).toEqual([
      "https://a.example/eins",
      "https://a.example/zwei",
    ]);
  });

  it("fills up with the best pages that are not own, aggregator or directory", () => {
    const items = [
      item(1, { own: true }),
      item(2, { aggregator: true }),
      item(3, { directory: true }),
      item(4, { tracked: { label: "A" } }),
      item(5),
      item(6),
    ];
    expect(selectRivals(items)).toEqual([
      "https://seite-4.example/",
      "https://seite-5.example/",
    ]);
  });

  it("never picks an own page even when its domain is tracked", () => {
    const items = [item(1, { own: true, tracked: { label: "A" } }), item(2)];
    expect(selectRivals(items)).toEqual(["https://seite-2.example/"]);
  });

  it("returns fewer than two when fewer qualify, and none without a SERP", () => {
    expect(selectRivals([item(1, { own: true }), item(2)])).toHaveLength(1);
    expect(selectRivals([])).toEqual([]);
  });

  it("walks the list in rank order whatever order it comes in", () => {
    const items = [item(9), item(2), item(5)];
    expect(selectRivals(items)).toEqual([
      "https://seite-2.example/",
      "https://seite-5.example/",
    ]);
  });
});

describe("buildOwnOptions", () => {
  const own = (rank: number, path: string) => ({
    url: `https://meine-seite.example/${path}`,
    rank,
    title: path,
  });

  it("marks the best own page as ranking and the others as duplicates", () => {
    const { options, defaultUrl } = buildOwnOptions(
      [own(9, "b"), own(4, "a")],
      null,
    );
    expect(options.map((o) => [o.url, o.source, o.rank])).toEqual([
      ["https://meine-seite.example/a", "ranking", 4],
      ["https://meine-seite.example/b", "duplicate", 9],
    ]);
    expect(defaultUrl).toBe("https://meine-seite.example/a");
  });

  it("flags the target on a ranking url instead of dropping it", () => {
    const { options } = buildOwnOptions(
      [own(4, "a"), own(20, "preise")],
      "https://meine-seite.example/a/",
    );
    expect(options.map((o) => [o.source, o.isTarget])).toEqual([
      ["ranking", true],
      ["duplicate", false],
    ]);
  });

  it("adds an unranked target and uses it as the default without a ranking", () => {
    const { options, defaultUrl } = buildOwnOptions(
      [],
      "https://meine-seite.example/ziel",
    );
    expect(options).toEqual([
      {
        url: "https://meine-seite.example/ziel",
        source: "target",
        rank: null,
        title: null,
        isTarget: true,
      },
    ]);
    expect(defaultUrl).toBe("https://meine-seite.example/ziel");
  });

  it("has no default without a ranking and without a target", () => {
    expect(buildOwnOptions([], null)).toEqual({
      options: [],
      defaultUrl: null,
    });
  });

  it("does not list one url twice", () => {
    const { options } = buildOwnOptions([own(4, "a"), own(5, "a")], null);
    expect(options).toHaveLength(1);
  });
});
