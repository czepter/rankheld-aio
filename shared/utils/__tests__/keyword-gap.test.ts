import { describe, expect, it } from "vitest";

import {
  filterRows,
  keywordGapTable,
  sortRows,
} from "../../exports/keyword-gap";
import {
  GAP_WEAK_DISTANCE,
  bestRank,
  buildGapRows,
  type BuildGapInput,
  classifyGap,
  countGapRows,
  inView,
  type GapListRow,
} from "../keyword-gap";

const side = (rank: number | null) => ({ rank });

describe("classifyGap", () => {
  it("is shared with ownSource gsc for a competitor keyword with 12 impressions and no provider rank", () => {
    expect(
      classifyGap({
        own: null,
        competitors: [side(3)],
        gsc: { impressions: 12, position: 9.2 },
      }),
    ).toMatchObject({ state: "shared", weak: false, ownSource: "gsc" });
  });

  it("is missing with 0 impressions", () => {
    expect(
      classifyGap({
        own: null,
        competitors: [side(3)],
        gsc: { impressions: 0, position: null },
      }),
    ).toMatchObject({ state: "missing", weak: false, ownSource: null });
  });

  it("is missing without any Search Console figure", () => {
    expect(
      classifyGap({ own: null, competitors: [side(3), null], gsc: null }),
    ).toMatchObject({ state: "missing", ownSource: null });
  });

  it("is own_only when only the own site ranks", () => {
    expect(
      classifyGap({ own: side(4), competitors: [null, null], gsc: null }),
    ).toMatchObject({ state: "own_only", weak: false, ownSource: "provider" });
  });

  it("flags own 25 against a best competitor 8 as weak", () => {
    expect(
      classifyGap({
        own: side(25),
        competitors: [side(8), side(40)],
        gsc: null,
      }),
    ).toMatchObject({ state: "shared", weak: true, ownSource: "provider" });
  });

  it("does not flag own 12 against 8", () => {
    expect(
      classifyGap({ own: side(12), competitors: [side(8)], gsc: null }),
    ).toMatchObject({ state: "shared", weak: false });
  });

  it("flags only a distance of MORE than the constant", () => {
    expect(GAP_WEAK_DISTANCE).toBe(10);
    expect(
      classifyGap({ own: side(18), competitors: [side(8)], gsc: null }).weak,
    ).toBe(false);
    expect(
      classifyGap({ own: side(19), competitors: [side(8)], gsc: null }).weak,
    ).toBe(true);
  });

  it("uses the measured position of a row known only from Search Console", () => {
    expect(
      classifyGap({
        own: null,
        competitors: [side(3)],
        gsc: { impressions: 40, position: 21.5 },
      }),
    ).toMatchObject({ state: "shared", weak: true, ownSource: "gsc" });
  });

  it("never flags a row whose rank the provider did not give: null is not 0", () => {
    expect(
      classifyGap({ own: side(null), competitors: [side(1)], gsc: null }),
    ).toMatchObject({ state: "shared", weak: false });
    expect(
      classifyGap({ own: side(30), competitors: [side(null)], gsc: null }),
    ).toMatchObject({ state: "shared", weak: false });
  });

  it("says nothing about the own site when its list is unavailable", () => {
    expect(
      classifyGap({
        ownAvailable: false,
        own: null,
        competitors: [side(3)],
        gsc: { impressions: 5, position: 2 },
      }),
    ).toMatchObject({ state: null, weak: false, ownSource: null });
  });
});

describe("bestRank", () => {
  it("ignores unknown ranks", () => {
    expect(bestRank([null, 7, 3, null])).toBe(3);
    expect(bestRank([null])).toBeNull();
    expect(bestRank([])).toBeNull();
  });
});

type Plain = {
  own: readonly GapListRow[] | null;
  competitors: readonly (readonly GapListRow[] | null)[];
} & Pick<BuildGapInput, "gsc" | "tracked" | "saved">;

/** Lists that are exhaustive: every row the provider has. */
function build(input: Plain) {
  return buildGapRows({
    ...input,
    own: input.own ? { rows: input.own, exhaustive: true } : null,
    competitors: input.competitors.map((rows) =>
      rows ? { rows, exhaustive: true } : null,
    ),
  });
}

const row = (
  keyword: string,
  rank: number | null,
  over: Partial<GapListRow> = {},
): GapListRow => ({
  keyword,
  rank,
  volume: 100,
  estimatedTraffic: 10,
  cpc: 0.5,
  rankingUrl: `https://x.test/${keyword}`,
  difficulty: 30,
  ...over,
});

describe("buildGapRows", () => {
  it("joins the lists by normalised keyword and classifies every row", () => {
    const rows = build({
      own: [row("Wärmepumpe Preis", 25), row("nur ich", 3)],
      competitors: [
        [
          row("wärmepumpe  preis", 8),
          row("wärmepumpe kosten", 5, { volume: 900 }),
        ],
        [row("wärmepumpe kosten", 9)],
      ],
      gsc: new Map(),
      tracked: new Set(["nur ich"]),
      saved: new Set(),
    });
    const by = Object.fromEntries(rows.map((r) => [r.normalizedKeyword, r]));
    expect(by["wärmepumpe preis"]).toMatchObject({
      state: "shared",
      weak: true,
      ownRank: 25,
      bestCompetitorRank: 8,
    });
    expect(by["wärmepumpe kosten"]).toMatchObject({
      state: "missing",
      ownRank: null,
      bestCompetitorRank: 5,
      volume: 900,
    });
    expect(by["wärmepumpe kosten"]!.competitors.map((c) => c?.rank)).toEqual([
      5, 9,
    ]);
    expect(by["nur ich"]).toMatchObject({ state: "own_only", tracked: true });
    expect(rows[0]!.normalizedKeyword).toBe("wärmepumpe kosten");
  });

  it("makes a keyword known only from Search Console shared, with its figures", () => {
    const rows = build({
      own: [],
      competitors: [[row("wärmepumpe kosten", 3)]],
      gsc: new Map([
        ["wärmepumpe kosten", { impressions: 12, clicks: 1, position: 14.2 }],
      ]),
      tracked: new Set(),
      saved: new Set(),
    });
    expect(rows[0]).toMatchObject({
      state: "shared",
      ownSource: "gsc",
      ownRank: null,
      gsc: { impressions: 12, clicks: 1, position: 14.2 },
    });
  });

  it("keeps the best rank of a keyword that a list holds twice, and a rank beats an unknown rank", () => {
    const rows = build({
      own: [row("a b", null), row("A  B", 7), row("a b", 9)],
      competitors: [[row("a b", 2)]],
      gsc: new Map(),
      tracked: new Set(),
      saved: new Set(),
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.ownRank).toBe(7);
  });

  it("leaves the state of every row open while the own list is unavailable", () => {
    const rows = build({
      own: null,
      competitors: [[row("a", 1)]],
      gsc: new Map(),
      tracked: new Set(),
      saved: new Set(),
    });
    expect(rows[0]).toMatchObject({ state: null, weak: false });
    expect(countGapRows(rows).counts).toEqual({
      missing: 0,
      weak: 0,
      shared: 0,
      own_only: 0,
    });
    expect(countGapRows(rows).undecided).toBe(1);
  });

  it("takes a competitor list that could not be loaded as an empty column", () => {
    const rows = build({
      own: [row("a", 5)],
      competitors: [null, [row("a", 2)]],
      gsc: new Map(),
      tracked: new Set(),
      saved: new Set(),
    });
    expect(rows[0]!.competitors).toEqual([
      null,
      { rank: 2, url: "https://x.test/a", estimatedTraffic: 10 },
    ]);
  });

  it("does not call a keyword own_only while a competitor list is missing: nobody can say the competitor does not rank", () => {
    const rows = build({
      own: [row("only mine", 5), row("both", 3)],
      competitors: [null, [row("both", 2)]],
      gsc: new Map(),
      tracked: new Set(),
      saved: new Set(),
    });
    const by = Object.fromEntries(rows.map((r) => [r.normalizedKeyword, r]));
    expect(by["only mine"]).toMatchObject({ state: null, certain: false });
    expect(by["both"]).toMatchObject({ state: "shared", certain: true });
    expect(countGapRows(rows)).toEqual({
      counts: { missing: 0, weak: 0, shared: 1, own_only: 0 },
      uncertain: { missing: 0, weak: 0, shared: 0, own_only: 0 },
      undecided: 1,
    });
  });

  it("sorts by volume with unknown volumes last", () => {
    const rows = build({
      own: [
        row("b", 1, { volume: null }),
        row("a", 1, { volume: 5 }),
        row("c", 1, { volume: 50 }),
      ],
      competitors: [],
      gsc: new Map(),
      tracked: new Set(),
      saved: new Set(),
    });
    expect(rows.map((r) => r.keyword)).toEqual(["c", "a", "b"]);
  });
});

describe("certainty of a state", () => {
  const rowsOf = (ownExhaustive: boolean, competitorExhaustive: boolean) =>
    buildGapRows({
      own: {
        rows: [row("only mine", 5), row("both", 30)],
        exhaustive: ownExhaustive,
      },
      competitors: [
        {
          rows: [row("only theirs", 2), row("both", 3)],
          exhaustive: competitorExhaustive,
        },
      ],
      gsc: new Map(),
      tracked: new Set(),
      saved: new Set(),
    });
  const by = (rows: ReturnType<typeof rowsOf>) =>
    Object.fromEntries(rows.map((r) => [r.normalizedKeyword, r]));

  it("changes nothing when every list is fully loaded", () => {
    const rows = by(rowsOf(true, true));
    expect(rows["only theirs"]).toMatchObject({
      state: "missing",
      certain: true,
    });
    expect(rows["only mine"]).toMatchObject({
      state: "own_only",
      certain: true,
    });
    expect(rows["both"]).toMatchObject({
      state: "shared",
      weak: true,
      certain: true,
    });
  });

  it("calls a keyword beyond the loaded rows of the own list missing, but not certain", () => {
    const rows = by(rowsOf(false, true));
    expect(rows["only theirs"]).toMatchObject({
      state: "missing",
      certain: false,
    });
    // a rank that was seen stays certain, and own_only needs the competitor list only
    expect(rows["only mine"]).toMatchObject({
      state: "own_only",
      certain: true,
    });
    expect(rows["both"]).toMatchObject({ certain: true });
  });

  it("calls own_only uncertain while a competitor list is cut off", () => {
    const rows = by(rowsOf(true, false));
    expect(rows["only mine"]).toMatchObject({
      state: "own_only",
      certain: false,
    });
    expect(rows["only theirs"]).toMatchObject({
      state: "missing",
      certain: true,
    });
  });

  it("calls shared uncertain only while an unseen competitor rank could make it weak", () => {
    const shared = (own: number, over: object = {}) =>
      classifyGap({
        own: { rank: own },
        competitors: [{ rank: 9 }, null],
        competitorsExhaustive: false,
        gsc: null,
        ...over,
      });
    // Own 14: a competitor at rank 3 or better would be more than 10 ahead.
    expect(shared(14)).toMatchObject({ weak: false, certain: false });
    // Own 11: not even rank 1 is more than 10 ahead.
    expect(shared(11)).toMatchObject({ weak: false, certain: true });
    // Already weak: more rows cannot take that back.
    expect(shared(30)).toMatchObject({ weak: true, certain: true });
    expect(shared(14, { competitorsExhaustive: true })).toMatchObject({
      certain: true,
    });
    expect(shared(14, { unseenCompetitor: false })).toMatchObject({
      certain: true,
    });
    expect(
      shared(14, { competitors: [{ rank: 9 }, { rank: 8 }] }),
    ).toMatchObject({ certain: true });
  });

  it("splits the counts and lets a filter hide the uncertain rows", () => {
    const rows = rowsOf(false, false);
    const { counts, uncertain } = countGapRows(rows);
    expect(counts).toMatchObject({ missing: 1, own_only: 1, shared: 1 });
    expect(uncertain).toMatchObject({ missing: 1, own_only: 1, shared: 0 });
    expect(
      filterRows(rows, { hideUncertain: true }).map((r) => r.normalizedKeyword),
    ).toEqual(["both"]);
    expect(filterRows(rows, {})).toHaveLength(3);
  });

  it("is never certain for a row without a state", () => {
    expect(
      classifyGap({
        ownAvailable: false,
        own: null,
        competitors: [],
        gsc: null,
      }).certain,
    ).toBe(false);
  });
});

describe("counts and views", () => {
  const rows = build({
    own: [row("shared ok", 5), row("shared weak", 40), row("only", 1)],
    competitors: [[row("shared ok", 3), row("shared weak", 2), row("gone", 1)]],
    gsc: new Map(),
    tracked: new Set(),
    saved: new Set(),
  });

  it("counts weak as a subset of shared", () => {
    expect(countGapRows(rows).counts).toEqual({
      missing: 1,
      weak: 1,
      shared: 2,
      own_only: 1,
    });
    expect(countGapRows(rows).uncertain).toEqual({
      missing: 0,
      weak: 0,
      shared: 0,
      own_only: 0,
    });
  });

  it("puts a row in the tab it belongs to", () => {
    const names = (view: Parameters<typeof inView>[1]) =>
      rows
        .filter((r) => inView(r, view))
        .map((r) => r.keyword)
        .sort();
    expect(names("missing")).toEqual(["gone"]);
    expect(names("weak")).toEqual(["shared weak"]);
    expect(names("shared")).toEqual(["shared ok", "shared weak"]);
    expect(names("own_only")).toEqual(["only"]);
  });
});

describe("filterRows and sortRows", () => {
  const rows = build({
    own: [row("rivale preise", 20, { volume: 10, difficulty: 10 })],
    competitors: [
      [
        row("rivale preise", 2, { volume: 10, difficulty: 10 }),
        row("wärmepumpe kosten", 4, { volume: 500, difficulty: 55 }),
        row("wärmepumpe test", 6, { volume: null, difficulty: null }),
      ],
    ],
    gsc: new Map(),
    tracked: new Set(),
    saved: new Set(),
  });

  it("hides brand terms, applies text terms and the tab", () => {
    expect(
      filterRows(rows, { brandTerms: ["Rivale"] }).map((r) => r.keyword),
    ).toEqual(["wärmepumpe kosten", "wärmepumpe test"]);
    expect(
      filterRows(rows, { q: "wärmepumpe", exclude: "test" }).map(
        (r) => r.keyword,
      ),
    ).toEqual(["wärmepumpe kosten"]);
    expect(filterRows(rows, {}, "missing")).toHaveLength(2);
  });

  it("leaves out rows without a value for a range, keeps a bound of 0", () => {
    expect(
      filterRows(rows, { volume: { min: 0 } }).map((r) => r.keyword),
    ).toEqual(["wärmepumpe kosten", "rivale preise"]);
    expect(
      filterRows(rows, { difficulty: { max: 20 } }).map((r) => r.keyword),
    ).toEqual(["rivale preise"]);
  });

  it("sorts with unknown values last in both directions", () => {
    expect(sortRows(rows, "volume", "desc").map((r) => r.keyword)).toEqual([
      "wärmepumpe kosten",
      "rivale preise",
      "wärmepumpe test",
    ]);
    expect(sortRows(rows, "volume", "asc").map((r) => r.keyword)).toEqual([
      "rivale preise",
      "wärmepumpe kosten",
      "wärmepumpe test",
    ]);
  });
});

describe("keywordGapTable", () => {
  it("has one rank column per compared domain, headed with the domain, and the view in the key", () => {
    const table = keywordGapTable(
      "example.com",
      ["rivale.de", "andere.de"],
      "weak",
    );
    expect(table.key).toBe("keyword-gap-weak");
    const headers = table.columns.map((c) => c.headerKey);
    expect(headers).toContain("domain:example.com");
    expect(headers).toContain("domain:rivale.de");
    expect(headers).toContain("domain:andere.de");
    expect(keywordGapTable("a.de", [], "all").key).toBe("keyword-gap");
  });
});
