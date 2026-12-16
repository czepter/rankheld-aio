import { describe, expect, it } from "vitest";

import {
  buildSerpContext,
  serpPageFor,
  type LatestSerp,
} from "../serp-context";

const serp = (over: Partial<LatestSerp> = {}): LatestSerp => ({
  date: "2026-12-10",
  items: [
    {
      rank: 1,
      url: "https://a-beispiel.de/seite",
      domain: "a-beispiel.de",
      title: "Hochzeitsfotograf Jena",
      description: "Beschreibung A",
      isFeaturedSnippet: true,
    },
    {
      rank: 4,
      url: "https://b-beispiel.de/",
      domain: "b-beispiel.de",
      title: "Fotos",
    },
  ],
  features: ["people_also_ask", "ai_overview"],
  featureItems: [
    {
      type: "people_also_ask",
      question: "  Was kostet ein Hochzeitsfotograf? ",
    },
    { type: "people_also_ask", question: "was kostet ein hochzeitsfotograf?" },
    { type: "people_also_ask", question: "" },
    { type: "ai_overview", url: "https://b-beispiel.de/" },
  ] as LatestSerp["featureItems"],
  aiOverviewSections: [
    {
      title: null,
      text: "Antwort",
      sourceUrls: ["https://c-beispiel.de/x", "https://a-beispiel.de/seite"],
    },
  ],
  ...over,
});

describe("buildSerpContext", () => {
  it("pins date, depth and the de-duplicated questions", () => {
    const ctx = buildSerpContext(serp());
    expect(ctx.date).toBe("2026-12-10");
    expect(ctx.depth).toBe(2);
    expect(ctx.paaQuestions).toEqual(["Was kostet ein Hochzeitsfotograf?"]);
    expect(ctx.features).toEqual(["people_also_ask", "ai_overview"]);
  });

  it("collects AI overview sources from sections and feature items", () => {
    expect(buildSerpContext(serp()).aiOverviewUrls.sort()).toEqual([
      "https://a-beispiel.de/seite",
      "https://b-beispiel.de/",
      "https://c-beispiel.de/x",
    ]);
  });

  it("names the featured snippet url from the item flag, else from the feature item", () => {
    expect(buildSerpContext(serp()).featuredSnippetUrl).toBe(
      "https://a-beispiel.de/seite",
    );
    const noFlag = serp({
      items: serp().items.map((i) => ({ ...i, isFeaturedSnippet: false })),
      featureItems: [
        { type: "featured_snippet", url: "https://z-beispiel.de/" },
      ] as LatestSerp["featureItems"],
    });
    expect(buildSerpContext(noFlag).featuredSnippetUrl).toBe(
      "https://z-beispiel.de/",
    );
  });

  it("treats rows without sections or questions as empty", () => {
    const ctx = buildSerpContext(
      serp({ aiOverviewSections: null, featureItems: [] }),
    );
    expect(ctx.paaQuestions).toEqual([]);
    expect(ctx.aiOverviewUrls).toEqual([]);
    expect(ctx.featuredSnippetUrl).toBe("https://a-beispiel.de/seite");
  });
});

describe("serpPageFor", () => {
  const data = serp();
  const ctx = buildSerpContext(data);

  it("reads rank, snippet and citation for a listed url", () => {
    expect(serpPageFor("https://www.a-beispiel.de/seite/", data, ctx)).toEqual({
      rank: 1,
      title: "Hochzeitsfotograf Jena",
      description: "Beschreibung A",
      citedInAiOverview: true,
      isFeaturedSnippet: true,
    });
  });

  it("gives a null rank for a url outside the list but keeps the citation", () => {
    expect(serpPageFor("https://c-beispiel.de/x", data, ctx)).toEqual({
      rank: null,
      title: null,
      description: null,
      citedInAiOverview: true,
      isFeaturedSnippet: false,
    });
  });

  it("gives null without a SERP day", () => {
    expect(serpPageFor("https://a-beispiel.de/", null, null)).toBeNull();
  });
});
