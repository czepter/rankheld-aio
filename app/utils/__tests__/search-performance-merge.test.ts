import { describe, expect, it } from "vitest";
import {
  mergeGroupRows,
  mergePageRows,
  mergeQueryRows,
} from "../search-performance-merge";

const g = (query: string, clicks: number, position: number | null = 3) => ({
  query,
  clicks,
  impressions: clicks * 10,
  ctr: 10,
  position,
});
const b = (query: string, clicks: number, position: number | null = 7) => ({
  query,
  clicks,
  impressions: clicks * 20,
  ctr: 5,
  position,
});

describe("mergeQueryRows", () => {
  it("joins on the normalized query and keeps both sides apart", () => {
    const rows = mergeQueryRows(
      [g("Foto Studio Jena", 64)],
      [b("  foto studio   jena", 21)],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.label).toBe("Foto Studio Jena");
    expect(rows[0]!.google!.position).toBe(3);
    expect(rows[0]!.bing!.position).toBe(7);
  });

  it("keeps a row if either source has it, Google order first", () => {
    const rows = mergeQueryRows([g("a", 5), g("b", 4)], [b("c", 3), b("a", 2)]);
    expect(rows.map((row) => row.key)).toEqual(["a", "b", "c"]);
    expect(rows[1]!.bing).toBeNull();
    expect(rows[2]!.google).toBeNull();
  });

  it("leaves a missing Bing cell null, never 0", () => {
    const [row] = mergeQueryRows([g("a", 5)], []);
    expect(row!.bing).toBeNull();
  });
});

describe("mergePageRows", () => {
  const google = [
    { id: "p1", url: "https://x.de/fotostudio/", clicks: 118 },
    { id: "p2", url: "https://x.de/portrait", clicks: 63 },
  ];

  it("joins on the page id, then on the normalized URL", () => {
    const rows = mergePageRows(google, [
      { url: "https://x.de/fotostudio-alt", pageId: "p1", clicks: 31 },
      { url: "https://X.de/portrait/", pageId: null, clicks: 15 },
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[0]!.bing!.clicks).toBe(31);
    expect(rows[1]!.bing!.clicks).toBe(15);
  });

  it("keeps an unmatched Bing URL as its own row without a detail link", () => {
    const rows = mergePageRows(google, [
      { url: "https://x.de/neu", pageId: null, clicks: 4 },
    ]);
    const own = rows.at(-1)!;
    expect(own.google).toBeNull();
    expect(own.pageId).toBeNull();
    expect(rows[0]!.pageId).toBe("p1");
  });

  it("adds Bing rows that resolve to the same page", () => {
    const rows = mergePageRows(google, [
      {
        url: "https://x.de/portrait",
        pageId: "p2",
        clicks: 40,
        impressions: 400,
        ctr: 10,
        position: 2,
        change: 1,
      },
      {
        url: "https://x.de/portrait/",
        pageId: "p2",
        clicks: 25,
        impressions: 100,
        ctr: 25,
        position: 6,
        change: -1,
      },
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[1]!.bing).toMatchObject({
      clicks: 65,
      impressions: 500,
      ctr: 13,
      position: 2.8,
      change: null,
    });
  });

  it("links a Bing-only row to its project page", () => {
    const rows = mergePageRows(google, [
      { url: "https://x.de/anders", pageId: "p9", clicks: 4 },
    ]);
    expect(rows.at(-1)!.pageId).toBe("p9");
  });
});

describe("mergeGroupRows", () => {
  it("joins on the group id", () => {
    const rows = mergeGroupRows(
      [{ id: "g1", name: "Foto" }],
      [{ groupId: "g1" }, { groupId: "g2" }],
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]!.label).toBe("Foto");
    expect(rows[1]!.google).toBeNull();
  });
});
