import { describe, expect, it } from "vitest";

import type { SerpResultItem } from "../../types/serp-rankings";
import { isRankheldSerpTag } from "../serp-task-tag";
import {
  SerpPreviewRequestSchema,
  buildSerpPreviewTag,
  closeSerpPreviewState,
  fuseSerpReads,
  isSerpPreviewTag,
  parseSerpPreviewTag,
  serpPreviewEstimate,
} from "../serp-preview";

function item(
  rank: number,
  domain: string,
  extra: Partial<SerpResultItem> = {},
) {
  return {
    rank,
    domain,
    url: `https://${domain}/r${rank}`,
    title: `${domain} at ${rank}`,
    ...extra,
  } satisfies SerpResultItem;
}

describe("preview task tag", () => {
  it("builds and parses rhpv|cuid|seq", () => {
    const tag = buildSerpPreviewTag("ck9a0b1c2d3e", 2);
    expect(tag).toBe("rhpv|ck9a0b1c2d3e|2");
    expect(parseSerpPreviewTag(tag)).toEqual({
      previewCuid: "ck9a0b1c2d3e",
      seq: 2,
    });
    expect(isSerpPreviewTag(tag)).toBe(true);
  });

  it("never passes the measurement provenance rule of RANKH-23", () => {
    expect(isRankheldSerpTag("rhpv|abc|1")).toBe(false);
    expect(isRankheldSerpTag(buildSerpPreviewTag("abc123", 1))).toBe(false);
  });

  it("rejects tags of other forms", () => {
    for (const tag of [
      "",
      "run:12",
      "rhpv|abc",
      "rhpv|ABC|1",
      "rhpv|abc|1|2",
      "rhpv:abc:1",
      "xrhpv|abc|1",
    ]) {
      expect(isSerpPreviewTag(tag), tag).toBe(false);
      expect(parseSerpPreviewTag(tag), tag).toBeNull();
    }
  });
});

describe("fuseSerpReads", () => {
  it("puts A (1, 2, 1) before B (2, 1, 2)", () => {
    const rows = fuseSerpReads([
      [item(1, "a.de"), item(2, "b.de")],
      [item(1, "b.de"), item(2, "a.de")],
      [item(1, "a.de"), item(2, "b.de")],
    ]);
    expect(rows.map((row) => row.domain)).toEqual(["a.de", "b.de"]);
    expect(rows[0]).toMatchObject({ rank: 1, readsPresent: 3, bestRank: 1 });
    expect(rows[1]).toMatchObject({ rank: 2, readsPresent: 3, bestRank: 1 });
  });

  it("ranks a domain present once at rank 3 below a domain at rank 5 in all three reads", () => {
    const rows = fuseSerpReads([
      [item(3, "once.de"), item(5, "steady.de")],
      [item(5, "steady.de")],
      [item(5, "steady.de")],
    ]);
    expect(rows.map((row) => row.domain)).toEqual(["steady.de", "once.de"]);
    expect(rows[1]).toMatchObject({ readsPresent: 1, bestRank: 3 });
  });

  it("makes one row per domain, using its best result in the read", () => {
    const rows = fuseSerpReads([
      [item(1, "a.de"), item(4, "a.de"), item(2, "b.de")],
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ domain: "a.de", url: "https://a.de/r1" });
  });

  it("takes url and title from the read where the domain ranked best, the earliest on a tie", () => {
    const rows = fuseSerpReads([
      [item(2, "a.de", { url: "https://a.de/first", title: "first" })],
      [item(1, "a.de", { url: "https://a.de/best", title: "best" })],
      [item(1, "a.de", { url: "https://a.de/later", title: "later" })],
    ]);
    expect(rows[0]).toMatchObject({ url: "https://a.de/best", title: "best" });
  });

  it("breaks score ties by best single rank, then by domain", () => {
    // Same score is only possible with the same rank multiset: use equal ranks.
    const rows = fuseSerpReads([[item(1, "z.de")], [item(1, "a.de")]]);
    expect(rows.map((row) => row.domain)).toEqual(["a.de", "z.de"]);
  });

  it("treats www and case as the same domain", () => {
    const rows = fuseSerpReads([
      [item(1, "WWW.Example.de")],
      [item(3, "example.de")],
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ domain: "example.de", readsPresent: 2 });
  });

  it("cuts the output to depth rows", () => {
    const read = Array.from({ length: 12 }, (_, index) =>
      item(index + 1, `site${index}.de`),
    );
    expect(fuseSerpReads([read], 60, 10)).toHaveLength(10);
    expect(fuseSerpReads([read])).toHaveLength(12);
  });

  it("returns nothing for no usable read", () => {
    expect(fuseSerpReads([])).toEqual([]);
  });
});

describe("serpPreviewEstimate", () => {
  it("prices reads at serpTaskUsd of the depth; expected equals max", () => {
    const one = serpPreviewEstimate({
      keyword: "hochzeit",
      depth: 10,
      reads: 1,
    });
    const three = serpPreviewEstimate({
      keyword: "hochzeit",
      depth: 10,
      reads: 3,
    });
    // one result page plus the poisoned-SERP check page, at 0.0006 each
    expect(one.expectedUsd).toBeCloseTo(0.0012, 8);
    expect(three.expectedUsd).toBeCloseTo(0.0036, 8);
    expect(three.maxUsd).toBe(three.expectedUsd);
    expect(three.units).toBe(3);
    expect(three.pricesAsOf).toBeTruthy();
  });

  it("is eleven pages at depth 100 and five times for a search operator", () => {
    const deep = serpPreviewEstimate({
      keyword: "hochzeit",
      depth: 100,
      reads: 3,
    });
    expect(deep.maxUsd).toBeCloseTo(3 * 11 * 0.0006, 8);
    const operator = serpPreviewEstimate({
      keyword: "site:example.de",
      depth: 10,
      reads: 1,
    });
    expect(operator.maxUsd).toBeCloseTo(5 * 0.0012, 8);
    expect(operator.assumptions.map((a) => a.key)).toContain("searchOperator");
  });
});

describe("fuseSerpReads domain keying", () => {
  it("keys domains with the given function, so two spellings are one row", () => {
    const rows = fuseSerpReads(
      [[item(1, "Bäcker.de")], [item(2, "xn--bcker-kva.de")]],
      undefined,
      undefined,
      (domain) => (domain === "Bäcker.de" ? "xn--bcker-kva.de" : domain),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ readsPresent: 2, bestRank: 1 });
  });
});

describe("closeSerpPreviewState", () => {
  it("stays pending while a read is posted", () => {
    expect(closeSerpPreviewState(["ok", "posted"])).toBe("pending");
  });
  it("is done when every read is usable", () => {
    expect(closeSerpPreviewState(["ok", "partial", "ok"])).toBe("done");
  });
  it("is partial with 2 usable reads and 1 failed", () => {
    expect(closeSerpPreviewState(["ok", "ok", "failed"])).toBe("partial");
  });
  it("closes with the reads it has once it waited long enough, a posted read counting as not usable", () => {
    const waited = { waitedLongEnough: true };
    expect(closeSerpPreviewState(["ok", "ok", "posted"], waited)).toBe(
      "partial",
    );
    expect(closeSerpPreviewState(["posted", "failed"], waited)).toBe("failed");
    expect(closeSerpPreviewState(["ok", "posted"])).toBe("pending");
  });
  it("is failed with no usable read, abandoned and empty included", () => {
    expect(closeSerpPreviewState(["failed", "empty", "abandoned"])).toBe(
      "failed",
    );
    expect(closeSerpPreviewState([])).toBe("failed");
  });
});

describe("SerpPreviewRequestSchema", () => {
  it("takes the body shape and nothing about values", () => {
    expect(
      SerpPreviewRequestSchema.safeParse({
        keyword: "x",
        locationCode: 2276,
        languageCode: "de",
        maxCostUsd: 0.01,
      }).success,
    ).toBe(true);
    expect(
      SerpPreviewRequestSchema.safeParse({ keyword: 1, locationCode: "x" })
        .success,
    ).toBe(false);
  });
});
