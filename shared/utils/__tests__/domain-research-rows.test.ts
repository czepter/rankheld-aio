import { describe, expect, it } from "vitest";

import {
  domainKeywordRowKey,
  domainPageRowKey,
  sortDomainKeywordRows,
  sortDomainPageRows,
  uniqueDomainKeywordRows,
  uniqueDomainPageRows,
} from "../domain-research-rows";
import type {
  DomainKeywordRow,
  DomainPageRow,
} from "../../types/domain-research";

const kw = (
  keyword: string,
  extra: Partial<DomainKeywordRow> = {},
): DomainKeywordRow => ({
  keyword,
  rank: null,
  volume: null,
  estimatedTraffic: null,
  cpc: null,
  rankingUrl: `https://example.com/${keyword}`,
  difficulty: null,
  tracked: false,
  saved: false,
  ...extra,
});

const pg = (
  url: string,
  extra: Partial<DomainPageRow> = {},
): DomainPageRow => ({
  url,
  estimatedTraffic: null,
  keywordCount: null,
  ...extra,
});

describe("sortDomainKeywordRows", () => {
  it("sorts every keyword column asc and desc with nulls last both ways", () => {
    const rows = [
      kw("a", {
        estimatedTraffic: 30,
        rank: 5,
        volume: 200,
        difficulty: 40,
        cpc: 1.5,
      }),
      kw("missing", {
        estimatedTraffic: null,
        rank: null,
        volume: null,
        difficulty: null,
        cpc: null,
      }),
      kw("zero", {
        estimatedTraffic: 0,
        rank: 1,
        volume: 0,
        difficulty: 0,
        cpc: 0,
      }),
      kw("b", {
        estimatedTraffic: 120,
        rank: 12,
        volume: 1000,
        difficulty: 80,
        cpc: 4.2,
      }),
      kw("missing2", {
        estimatedTraffic: null,
        rank: null,
        volume: null,
        difficulty: null,
        cpc: null,
      }),
    ];

    const names = (list: DomainKeywordRow[]) => list.map((r) => r.keyword);

    expect(
      names(sortDomainKeywordRows(rows, { key: "traffic", dir: "asc" })),
    ).toEqual(["zero", "a", "b", "missing", "missing2"]);
    expect(
      names(sortDomainKeywordRows(rows, { key: "traffic", dir: "desc" })),
    ).toEqual(["b", "a", "zero", "missing", "missing2"]);

    expect(
      names(sortDomainKeywordRows(rows, { key: "rank", dir: "asc" })),
    ).toEqual(["zero", "a", "b", "missing", "missing2"]);
    expect(
      names(sortDomainKeywordRows(rows, { key: "rank", dir: "desc" })),
    ).toEqual(["b", "a", "zero", "missing", "missing2"]);

    expect(
      names(sortDomainKeywordRows(rows, { key: "volume", dir: "asc" })),
    ).toEqual(["zero", "a", "b", "missing", "missing2"]);
    expect(
      names(sortDomainKeywordRows(rows, { key: "volume", dir: "desc" })),
    ).toEqual(["b", "a", "zero", "missing", "missing2"]);

    expect(
      names(sortDomainKeywordRows(rows, { key: "difficulty", dir: "asc" })),
    ).toEqual(["zero", "a", "b", "missing", "missing2"]);
    expect(
      names(sortDomainKeywordRows(rows, { key: "difficulty", dir: "desc" })),
    ).toEqual(["b", "a", "zero", "missing", "missing2"]);

    expect(
      names(sortDomainKeywordRows(rows, { key: "cpc", dir: "asc" })),
    ).toEqual(["zero", "a", "b", "missing", "missing2"]);
    expect(
      names(sortDomainKeywordRows(rows, { key: "cpc", dir: "desc" })),
    ).toEqual(["b", "a", "zero", "missing", "missing2"]);
  });

  it("preserves incoming order for equal values in both directions", () => {
    const ties = [
      kw("first", { volume: 100 }),
      kw("second", { volume: 100 }),
      kw("third", { volume: 100 }),
    ];
    for (const dir of ["asc", "desc"] as const) {
      expect(
        sortDomainKeywordRows(ties, { key: "volume", dir }).map(
          (r) => r.keyword,
        ),
      ).toEqual(["first", "second", "third"]);
    }
  });

  it("handles NaN as missing and leaves input array unmutated", () => {
    const rows = [
      kw("nan", { estimatedTraffic: Number.NaN }),
      kw("low", { estimatedTraffic: 5 }),
      kw("high", { estimatedTraffic: 50 }),
    ];
    expect(
      sortDomainKeywordRows(rows, { key: "traffic", dir: "asc" }).map(
        (r) => r.keyword,
      ),
    ).toEqual(["low", "high", "nan"]);
    expect(
      sortDomainKeywordRows(rows, { key: "unknown", dir: "desc" }).map(
        (r) => r.keyword,
      ),
    ).toEqual(["nan", "low", "high"]);
    expect(rows.map((r) => r.keyword)).toEqual(["nan", "low", "high"]);
  });
});

describe("sortDomainPageRows", () => {
  it("sorts traffic and keywordCount asc/desc with nulls last and stable ties", () => {
    const rows = [
      pg("https://example.com/a", { estimatedTraffic: 20, keywordCount: 5 }),
      pg("https://example.com/none", {
        estimatedTraffic: null,
        keywordCount: null,
      }),
      pg("https://example.com/zero", { estimatedTraffic: 0, keywordCount: 0 }),
      pg("https://example.com/b", { estimatedTraffic: 20, keywordCount: 15 }),
      pg("https://example.com/none2", {
        estimatedTraffic: null,
        keywordCount: null,
      }),
    ];
    const urls = (list: DomainPageRow[]) =>
      list.map((r) => r.url.replace("https://example.com/", ""));

    expect(
      urls(sortDomainPageRows(rows, { key: "traffic", dir: "asc" })),
    ).toEqual(["zero", "a", "b", "none", "none2"]);
    expect(
      urls(sortDomainPageRows(rows, { key: "traffic", dir: "desc" })),
    ).toEqual(["a", "b", "zero", "none", "none2"]);
    expect(
      urls(sortDomainPageRows(rows, { key: "keywordCount", dir: "asc" })),
    ).toEqual(["zero", "a", "b", "none", "none2"]);
    expect(
      urls(sortDomainPageRows(rows, { key: "keywordCount", dir: "desc" })),
    ).toEqual(["b", "a", "zero", "none", "none2"]);
    expect(
      urls(sortDomainPageRows(rows, { key: "unknown", dir: "asc" })),
    ).toEqual(["a", "none", "zero", "b", "none2"]);
  });
});

describe("domain row keys and deduplication", () => {
  it("deduplicates keyword rows by keyword keeping first occurrence", () => {
    expect(domainKeywordRowKey(kw("seo"))).toBe("seo");
    expect(domainKeywordRowKey(kw("   "))).toBeNull();

    const rows = [
      kw("alpha", { volume: 100 }),
      kw("beta", { volume: 200 }),
      kw("alpha", { volume: 999 }),
      kw("   ", { volume: 1 }),
      kw("   ", { volume: 2 }),
    ];
    const unique = uniqueDomainKeywordRows(rows);
    expect(unique.map((r) => [r.keyword, r.volume])).toEqual([
      ["alpha", 100],
      ["beta", 200],
      ["   ", 1],
      ["   ", 2],
    ]);
  });

  it("deduplicates page rows by url keeping first occurrence", () => {
    expect(domainPageRowKey(pg("https://example.com/a"))).toBe(
      "https://example.com/a",
    );
    expect(domainPageRowKey(pg(" "))).toBeNull();

    const rows = [
      pg("https://example.com/a", { keywordCount: 10 }),
      pg("https://example.com/b", { keywordCount: 20 }),
      pg("https://example.com/a", { keywordCount: 99 }),
    ];
    const unique = uniqueDomainPageRows(rows);
    expect(unique.map((r) => [r.url, r.keywordCount])).toEqual([
      ["https://example.com/a", 10],
      ["https://example.com/b", 20],
    ]);
  });
});
