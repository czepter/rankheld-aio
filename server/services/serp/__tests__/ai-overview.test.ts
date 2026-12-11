import { describe, expect, it } from "vitest";

import { summarizeAiOverview } from "../ai-overview";

const citation = (domain: string | null) => ({
  type: "ai_overview",
  rank: 1,
  domain,
  url: null,
  title: null,
  blockRankAbsolute: 1,
  rating: null,
  phone: null,
  cid: null,
});

describe("summarizeAiOverview", () => {
  it("counts measured, on-page and own days over the window rows", () => {
    const rows = [
      { features: [], featureItems: [] },
      { features: ["ai_overview"], featureItems: [] },
      {
        features: ["ai_overview"],
        featureItems: [citation("other.de"), citation("www.acme.de")],
      },
      // older row without the flag but with citations still counts as on page
      { features: [], featureItems: [citation("shop.acme.de")] },
    ];
    expect(summarizeAiOverview(rows, "acme.de")).toEqual({
      measuredDays: 4,
      onPageDays: 3,
      ownDays: 2,
      sourceDays: { "other.de": 1, "acme.de": 1, "shop.acme.de": 1 },
    });
  });

  it("ignores other feature types, null domains and look-alike domains", () => {
    const rows = [
      {
        features: ["ai_overview"],
        featureItems: [
          citation(null),
          citation("notacme.de"),
          { ...citation("acme.de"), type: "images" },
        ],
      },
    ];
    expect(summarizeAiOverview(rows, "acme.de")).toEqual({
      measuredDays: 1,
      onPageDays: 1,
      ownDays: 0,
      sourceDays: { "notacme.de": 1 },
    });
  });

  it("is all zero without rows", () => {
    expect(summarizeAiOverview([], "acme.de")).toEqual({
      measuredDays: 0,
      onPageDays: 0,
      ownDays: 0,
      sourceDays: {},
    });
  });
});
