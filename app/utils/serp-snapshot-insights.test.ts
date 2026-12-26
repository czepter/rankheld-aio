import { describe, expect, it } from "vitest";
import {
  firstOrganicPosition,
  localPackSentence,
  ownHitLabels,
  relatedSearches,
  serpQuestions,
  summarizeAds,
  summarizeAiOverview,
  summarizeLocalPack,
  type DomainMatchers,
} from "./serp-snapshot-insights";
import { comparisonCutoff, isNewResult } from "./serp-snapshot-insights";
import { germanT } from "../test/locale-t";
import type {
  SerpFeatureItem,
  SerpResultItem,
  SerpSnapshot,
} from "~~/shared/types/serp-rankings";

const organic = (rank: number, rankAbsolute: number | null, domain = "x.de") =>
  ({
    rank,
    rankAbsolute,
    domain,
    url: `https://${domain}/${rank}`,
    title: null,
  }) as unknown as SerpResultItem;

const feature = (
  type: SerpFeatureItem["type"],
  extra: Partial<SerpFeatureItem> = {},
): SerpFeatureItem => ({
  type,
  rank: 1,
  domain: null,
  url: null,
  title: null,
  blockRankAbsolute: null,
  rating: null,
  phone: null,
  cid: null,
  ...extra,
});

const snapshot = (extra: Partial<SerpSnapshot> = {}): SerpSnapshot =>
  ({
    ownDomain: "me.de",
    items: [organic(1, 4), organic(2, 5)],
    features: [],
    aiOverviewSections: [],
    featureItems: [],
    adsPresent: false,
    ...extra,
  }) as unknown as SerpSnapshot;

const matchers: DomainMatchers = {
  isOwn: (domain) => domain === "me.de",
  competitor: (domain) =>
    domain === "rival.de"
      ? {
          domain: "rival.de",
          label: null,
          rank: 3,
          avgPosition: null,
          placesAhead: null,
        }
      : null,
};

describe("firstOrganicPosition", () => {
  it("reads the page position of organic #1, falling back to its rank", () => {
    expect(firstOrganicPosition(snapshot())).toBe(4);
    expect(firstOrganicPosition(snapshot({ items: [organic(1, null)] }))).toBe(
      1,
    );
    expect(firstOrganicPosition(snapshot({ items: [] }))).toBeNull();
  });
});

describe("local pack sentence", () => {
  const pack = (
    domain: string,
    rank: number,
    blockRankAbsolute: number | null,
    rating: { value: number; votesCount: number } | null,
  ) => feature("local_pack", { domain, rank, blockRankAbsolute, rating });

  it("says the own domain is not in, with the figures", () => {
    const summary = summarizeLocalPack(
      snapshot({
        featureItems: [
          pack("a.de", 1, 1, { value: 5, votesCount: 40 }),
          pack("rival.de", 2, 2, { value: 5, votesCount: 82 }),
          pack("c.de", 3, 3, null),
        ],
      }),
      matchers,
    )!;
    const text = localPackSentence(germanT, summary);
    expect(text.tone).toBe("warn");
    expect(text.head).toBe("Local Pack: du bist nicht drin.");
    expect(text.rest).toBe(
      "3 Einträge, 3 davon vor Platz 1, Ø 5,0 Sterne bei Ø 61 Bewertungen. 1 Wettbewerber ist drin.",
    );
  });

  it("names the own place when in and counts only entries ahead of organic #1", () => {
    const summary = summarizeLocalPack(
      snapshot({
        featureItems: [pack("a.de", 1, 1, null), pack("me.de", 2, 9, null)],
      }),
      matchers,
    )!;
    const text = localPackSentence(germanT, summary);
    expect(text.tone).toBe("ok");
    expect(text.head).toBe("Local Pack: du bist drin (Platz 2).");
    expect(text.rest).toBe("2 Einträge, 1 davon vor Platz 1.");
  });

  it("drops the clauses whose data is missing", () => {
    const summary = summarizeLocalPack(
      snapshot({
        items: [organic(1, null)],
        featureItems: [pack("a.de", 1, null, null)],
      }),
      matchers,
    )!;
    expect(localPackSentence(germanT, summary).rest).toBe("1 Eintrag.");
  });

  it("is absent without local pack entries", () => {
    expect(summarizeLocalPack(snapshot(), matchers)).toBeNull();
  });
});

describe("ads summary", () => {
  const ad = (domain: string, blockRankAbsolute: number | null) =>
    feature("paid", { domain, blockRankAbsolute });

  it("is absent when the day had no ads", () => {
    expect(summarizeAds(snapshot(), matchers)).toEqual([]);
  });

  it("places ads above organic #1 on top and counts tracked competitors", () => {
    const [summary] = summarizeAds(
      snapshot({
        adsPresent: true,
        featureItems: [ad("rival.de", 1), ad("a.de", 2), ad("a.de", 3)],
      }),
      matchers,
    );
    expect(summary).toMatchObject({
      hasDetails: true,
      placement: "top",
      count: 3,
      domains: ["rival.de", "a.de"],
      competitors: 1,
    });
  });

  it("places ads below organic #1 at the bottom", () => {
    const summaries = summarizeAds(
      snapshot({ adsPresent: true, featureItems: [ad("a.de", 9)] }),
      matchers,
    );
    expect(summaries.map((ads) => ads.placement)).toEqual(["bottom"]);
  });

  it("splits ads above and below organic #1 into two blocks", () => {
    const summaries = summarizeAds(
      snapshot({
        adsPresent: true,
        featureItems: [ad("a.de", 1), ad("b.de", 2), ad("rival.de", 30)],
      }),
      matchers,
    );
    expect(summaries).toMatchObject([
      { placement: "top", count: 2, domains: ["a.de", "b.de"], competitors: 0 },
      { placement: "bottom", count: 1, domains: ["rival.de"], competitors: 1 },
    ]);
  });

  it("falls back to 'no details' on older rows", () => {
    expect(
      summarizeAds(snapshot({ adsPresent: true }), matchers),
    ).toMatchObject([{ hasDetails: false, count: 0 }]);
  });
});

describe("ai overview summary", () => {
  it("lists the cited domains once, flags competitors and own citations", () => {
    const summary = summarizeAiOverview(
      snapshot({
        features: ["ai_overview"],
        featureItems: [
          feature("ai_overview", { domain: "a.de" }),
          feature("ai_overview", { domain: "a.de" }),
          feature("ai_overview", { domain: "rival.de" }),
        ],
      }),
      matchers,
    )!;
    expect(
      summary.sources.map(({ domain, own, competitor }) => ({
        domain,
        own,
        competitor,
      })),
    ).toEqual([
      { domain: "rival.de", own: false, competitor: true },
      { domain: "a.de", own: false, competitor: false },
    ]);
    expect(summary.citesOwn).toBe(false);
  });

  it("joins pages with their organic position and the answer's parts", () => {
    const summary = summarizeAiOverview(
      snapshot({
        items: [organic(3, null, "a.de"), organic(14, null, "me.de")],
        featureItems: [
          feature("ai_overview", {
            domain: "www.a.de",
            url: "https://www.a.de/3/#:~:text=x",
            passage: "Passage",
          }),
          feature("ai_overview", {
            domain: "www.google.com",
            url: "https://www.google.com/searchviewer/10?svid=1",
          }),
        ],
        aiOverviewSections: [
          {
            title: null,
            text: "Antwort",
            sourceUrls: ["https://www.a.de/3/#:~:text=x", "https://gone.de/"],
          },
        ],
      }),
      matchers,
    )!;
    expect(summary.sources[0]).toMatchObject({ domain: "a.de", position: 3 });
    expect(summary.sources[1]).toMatchObject({
      googleEntry: true,
      position: null,
    });
    expect(summary.parts[0]!.sources.map((s) => s.page.passage)).toEqual([
      "Passage",
    ]);
    expect(summary.ownResult).toMatchObject({
      domain: "me.de",
      page: { position: 14 },
    });
  });

  it("notices a citation of the own domain", () => {
    const summary = summarizeAiOverview(
      snapshot({
        featureItems: [feature("ai_overview", { domain: "me.de" })],
      }),
      matchers,
    )!;
    expect(summary.citesOwn).toBe(true);
  });

  it("is absent without the feature", () => {
    expect(summarizeAiOverview(snapshot(), matchers)).toBeNull();
  });
});

describe("questions", () => {
  it("keeps one entry per question and marks own sources", () => {
    const list = serpQuestions(
      snapshot({
        featureItems: [
          feature("people_also_ask", {
            question: "Was kostet es?",
            domain: "a.de",
          }),
          feature("people_also_ask", {
            question: "Wann buchen?",
            domain: "me.de",
          }),
          feature("people_also_ask", {
            question: "Wann buchen?",
            domain: "me.de",
          }),
          feature("people_also_ask", { domain: "old.de" }),
        ],
      }),
      (item) => item.domain === "me.de",
    );
    expect(list).toEqual([
      { question: "Was kostet es?", source: "a.de", own: false },
      { question: "Wann buchen?", source: "me.de", own: true },
    ]);
  });
});

describe("related searches", () => {
  const place = { locationCode: 2276, languageCode: "de" };
  const tracked = (
    id: string,
    keyword: string,
    position: number | null,
    device = "desktop",
  ) =>
    ({
      id,
      keyword,
      device,
      locationCode: 2276,
      languageCode: "de",
      position,
    }) as never;

  const snap = snapshot({
    featureItems: [
      feature("related_searches", { title: "Hochzeitsfotograf  Thüringen" }),
      feature("related_searches", { title: "standesamt jena fotograf" }),
      feature("related_searches", { title: "standesamt jena fotograf" }),
    ],
  });

  it("pairs a tracked search by normalised text and ignores a mobile tracking", () => {
    const rows = relatedSearches(
      snap,
      [
        tracked("m", "hochzeitsfotograf thüringen", 30, "mobile"),
        tracked("d", "Hochzeitsfotograf Thüringen", 21),
      ],
      place,
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]!.tracked).toEqual({ id: "d", position: 21 });
    expect(rows[1]!.tracked).toBeNull();
  });

  it("keeps an unranked tracked search tracked", () => {
    const rows = relatedSearches(
      snap,
      [tracked("d", "standesamt jena fotograf", null)],
      place,
    );
    expect(rows[1]!.tracked).toEqual({ id: "d", position: null });
  });
});

describe("own hit labels", () => {
  it("de-duplicates and puts the website first", () => {
    expect(
      ownHitLabels(
        [
          { profileLabel: "Instagram" },
          { profileLabel: null },
          { profileLabel: "Instagram" },
        ],
        "Website",
      ),
    ).toEqual(["Website", "Instagram"]);
  });
});

describe("isNewResult", () => {
  const previous = new Set(["https://a.de/"]);

  it("is new when the previous list did not hold the URL", () => {
    expect(isNewResult("https://b.de/", 4, previous, null)).toBe(true);
    expect(isNewResult("https://a.de/", 4, previous, null)).toBe(false);
  });

  it("is not new below the depth the previous list was checked to", () => {
    expect(isNewResult("https://b.de/", 31, previous, 30)).toBe(false);
    expect(isNewResult("https://b.de/", 30, previous, 30)).toBe(true);
  });
});

// RANKH-137: the line above the list names how far it compared.
describe("comparisonCutoff", () => {
  const ranks = (...values: number[]) => values.map((rank) => ({ rank }));

  it("names the compared depth when the list goes past it", () => {
    expect(
      comparisonCutoff({
        previousMeasuredAt: "2026-12-23",
        comparedDepth: 30,
        items: ranks(1, 30, 31, 48),
      }),
    ).toBe(30);
  });

  it("says nothing when every result shown was compared", () => {
    expect(
      comparisonCutoff({
        previousMeasuredAt: "2026-12-23",
        comparedDepth: 100,
        items: ranks(1, 2, 60),
      }),
    ).toBeNull();
    expect(
      comparisonCutoff({
        previousMeasuredAt: "2026-12-23",
        comparedDepth: 30,
        items: ranks(1, 30),
      }),
    ).toBeNull();
  });

  it("says nothing without a comparison or a recorded depth", () => {
    expect(
      comparisonCutoff({
        previousMeasuredAt: null,
        comparedDepth: 30,
        items: ranks(40),
      }),
    ).toBeNull();
    expect(
      comparisonCutoff({
        previousMeasuredAt: "2026-12-23",
        comparedDepth: null,
        items: ranks(40),
      }),
    ).toBeNull();
  });
});
