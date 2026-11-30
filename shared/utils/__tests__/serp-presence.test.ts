import { describe, expect, it } from "vitest";
import type { SerpFeatureItem } from "~~/shared/types/serp-rankings";
import {
  classifyPresence,
  findOwnBlockEntry,
  findOwnBlockPosition,
} from "../serp-presence";

const item = (
  domain: string | null,
  rank: number | null,
  overrides: Partial<SerpFeatureItem> = {},
): SerpFeatureItem => ({
  type: "compare_sites",
  rank,
  domain,
  url: domain ? `https://${domain}/` : null,
  title: "Entry",
  blockRankAbsolute: 4,
  rating: null,
  phone: null,
  cid: null,
  ...overrides,
});

describe("classifyPresence", () => {
  it.each([
    [5, null, "organic"],
    [null, 3, "block"],
    [5, 3, "both"],
    [null, null, "none"],
  ] as const)("(%s, %s) is %s", (organic, block, expected) => {
    expect(classifyPresence(organic, block)).toBe(expected);
  });
});

describe("findOwnBlockPosition", () => {
  it("takes the smallest spot among the own entries", () => {
    const items = [item("acme.de", 7), item("other.de", 1), item("acme.de", 3)];
    expect(findOwnBlockPosition(items, "acme.de")).toBe(3);
    expect(findOwnBlockEntry(items, "acme.de")?.rank).toBe(3);
  });

  it("ignores case and a leading www. on both sides", () => {
    expect(findOwnBlockPosition([item("ACME.de", 2)], "www.acme.DE")).toBe(2);
    expect(findOwnBlockPosition([item("www.acme.de", 2)], "acme.de")).toBe(2);
    expect(findOwnBlockPosition([item("acme.de", 2)], "WWW.Acme.de")).toBe(2);
  });

  it("counts subdomains, but not a look-alike suffix without a dot", () => {
    expect(findOwnBlockPosition([item("shop.acme.de", 5)], "acme.de")).toBe(5);
    expect(findOwnBlockPosition([item("notacme.de", 5)], "acme.de")).toBeNull();
    expect(
      findOwnBlockPosition([item("acme.de", 5)], "shop.acme.de"),
    ).toBeNull();
  });

  it("never matches an entry without a domain", () => {
    const items = [item(null, 1), item("", 2)];
    expect(findOwnBlockPosition(items, "acme.de")).toBeNull();
    expect(findOwnBlockPosition(items, "")).toBeNull();
  });

  it("ignores every other feature type", () => {
    const items = [item("acme.de", 1, { type: "local_pack" })];
    expect(findOwnBlockPosition(items, "acme.de")).toBeNull();
  });

  it("skips entries without a spot", () => {
    expect(findOwnBlockPosition([item("acme.de", null)], "acme.de")).toBeNull();
    expect(
      findOwnBlockPosition(
        [item("acme.de", null), item("acme.de", 6)],
        "acme.de",
      ),
    ).toBe(6);
  });

  it("is null for an empty list", () => {
    expect(findOwnBlockPosition([], "acme.de")).toBeNull();
    expect(findOwnBlockEntry([], "acme.de")).toBeNull();
  });
});
