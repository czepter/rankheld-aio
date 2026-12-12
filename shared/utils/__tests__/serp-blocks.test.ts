import { describe, expect, it } from "vitest";

import type { SerpFeatureItem } from "~~/shared/types/serp-rankings";
import { blockPresence, type SerpOwnIdentity } from "../serp-blocks";

const identity: SerpOwnIdentity = {
  domain: "example.com",
  profileUrls: ["instagram.com/example"],
  businessName: "Example Studio",
};

function item(partial: Partial<SerpFeatureItem>): SerpFeatureItem {
  return {
    type: "images",
    rank: 1,
    domain: null,
    url: null,
    title: null,
    blockRankAbsolute: null,
    rating: null,
    phone: null,
    cid: null,
    ...partial,
  };
}

const presence = (
  block: Parameters<typeof blockPresence>[0],
  featureItems: SerpFeatureItem[],
  who = identity,
  features: string[] = [block],
) => blockPresence(block, { features, featureItems }, who);

describe("blockPresence", () => {
  it("tells a missing block from a block without content", () => {
    expect(presence("ai_overview", [], identity, []).state).toBe("none");
    expect(presence("ai_overview", []).state).toBe("unknown");
  });

  it("reads the domain of an image from its page", () => {
    const result = presence("images", [
      item({ rank: 2, url: "https://other.de/a" }),
      item({ rank: 6, url: "https://www.example.com/a" }),
    ]);
    expect(result).toEqual({
      state: "in",
      entries: 2,
      places: [6],
      others: ["other.de"],
    });
  });

  it("counts an own profile as ourselves", () => {
    const result = presence("video", [
      item({ type: "video", url: "https://www.instagram.com/example/p/1" }),
    ]);
    expect(result.state).toBe("in");
  });

  const pack = [
    item({
      type: "local_pack",
      domain: "www.google.com",
      url: "https://www.google.com/searchviewer/10",
      title: "Example-Studio | Jena",
    }),
  ];

  it("finds us in the local pack by the business name", () => {
    expect(presence("local_pack", pack).state).toBe("in");
  });

  it("does not claim we are missing without a business name", () => {
    const result = presence("local_pack", pack, {
      ...identity,
      businessName: null,
    });
    expect(result.state).toBe("unknown");
    expect(result.others).toEqual(["Example-Studio | Jena"]);
  });

  it("does not claim we are missing from questions without sources", () => {
    const result = presence("people_also_ask", [
      item({ type: "people_also_ask", question: "Was kostet das?" }),
    ]);
    expect(result.state).toBe("unknown");
  });
});
