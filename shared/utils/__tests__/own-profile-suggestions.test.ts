import { describe, expect, it } from "vitest";
import {
  brandForm,
  brandKeys,
  matchBrand,
  profileFromUrl,
  profileStats,
  profileSuggestions,
  type SerpEntry,
} from "../own-profile-suggestions";

describe("profileFromUrl", () => {
  it.each([
    [
      "https://www.instagram.com/50mmfreunde/",
      "instagram.com/50mmfreunde",
      "50mmfreunde",
    ],
    [
      "https://www.instagram.com/50mmfreunde/p/Cxyz/",
      "instagram.com/50mmfreunde",
      "50mmfreunde",
    ],
    [
      "https://de-de.facebook.com/Brand.Name/",
      "de-de.facebook.com/Brand.Name",
      "Brand.Name",
    ],
    [
      "https://www.pinterest.de/50mmfreunde/_created/",
      "pinterest.de/50mmfreunde",
      "50mmfreunde",
    ],
    ["https://x.com/brand/status/123", "x.com/brand", "brand"],
    ["https://twitter.com/brand", "twitter.com/brand", "brand"],
    ["https://www.tiktok.com/@brand/video/1", "tiktok.com/@brand", "brand"],
    ["https://www.youtube.com/@brand/videos", "youtube.com/@brand", "brand"],
    ["https://www.youtube.com/c/brand", "youtube.com/c/brand", "brand"],
    [
      "https://www.youtube.com/channel/UC123",
      "youtube.com/channel/UC123",
      "UC123",
    ],
    ["https://www.youtube.com/user/brand/", "youtube.com/user/brand", "brand"],
    [
      "https://www.linkedin.com/company/brand-gmbh/posts",
      "linkedin.com/company/brand-gmbh",
      "brand-gmbh",
    ],
    [
      "https://de.linkedin.com/in/max-muster",
      "de.linkedin.com/in/max-muster",
      "max-muster",
    ],
    ["https://www.xing.com/pages/brand", "xing.com/pages/brand", "brand"],
    [
      "https://www.xing.com/profile/Max_Muster",
      "xing.com/profile/Max_Muster",
      "Max_Muster",
    ],
  ])("%s", (input, url, handle) => {
    expect(profileFromUrl(input)).toEqual({ url, handle });
  });

  it.each([
    "https://www.instagram.com/p/Cxyz/",
    "https://www.instagram.com/reel/Cxyz/",
    "https://www.instagram.com/explore/tags/x/",
    "https://www.facebook.com/groups/123",
    "https://www.facebook.com/events/123",
    "https://www.facebook.com/watch/?v=1",
    "https://www.pinterest.de/pin/123/",
    "https://www.pinterest.com/search/pins/?q=x",
    "https://x.com/search?q=x",
    "https://x.com/hashtag/brand",
    "https://x.com/i/events/1",
    "https://www.tiktok.com/discover/brand",
    "https://www.youtube.com/watch?v=abc",
    "https://www.youtube.com/channel",
    "https://www.linkedin.com/jobs/view/1",
    "https://www.linkedin.com/company",
    "https://www.xing.com/jobs/x",
    "https://www.instagram.com/",
    "https://example.com/brand",
  ])("no profile: %s", (input) => {
    expect(profileFromUrl(input)).toBeNull();
  });
});

describe("brandKeys", () => {
  it("combines name and registrable label", () => {
    expect(brandKeys("50mm Freunde", "https://www.50mm-freunde.de")).toEqual([
      "50mmfreunde",
    ]);
    expect(brandKeys("Acme Studio", "https://shop.acme.co.uk/x")).toEqual([
      "acmestudio",
      "acme",
    ]);
  });

  it("ignores keys shorter than 4 characters", () => {
    expect(brandKeys("abc", "https://abc.de")).toEqual([]);
  });

  it("forms agree across spellings", () => {
    expect(
      ["50mm freunde", "@50mmfreunde", "50mm-freunde"].map(brandForm),
    ).toEqual(["50mmfreunde", "50mmfreunde", "50mmfreunde"]);
  });
});

describe("matchBrand", () => {
  const keys = ["50mmfreunde"];
  it("matches in the title and returns the original spelling", () => {
    expect(
      matchBrand(keys, "Neu bei 50mm freunde (@x) • Pinterest", "x"),
    ).toEqual({ matchedIn: "title", matchedText: "50mm freunde" });
  });
  it("matches in the address and prefers it over the title", () => {
    expect(matchBrand(keys, "50mm freunde", "50mm_freunde")).toEqual({
      matchedIn: "address",
      matchedText: "50mm_freunde",
    });
  });
  it("returns null without a match", () => {
    expect(matchBrand(keys, "Other", "other")).toBeNull();
    expect(matchBrand([], "50mm freunde", "50mmfreunde")).toBeNull();
  });
});

const item = (rank: number, url: string, title = "") => ({ rank, url, title });

describe("profileStats", () => {
  it("counts SERPs and picks the best rank", () => {
    const entries: SerpEntry[] = [
      {
        cuid: "a",
        items: [
          item(5, "https://instagram.com/brand/p/1"),
          item(2, "https://instagram.com/brand"),
        ],
      },
      { cuid: "b", items: [item(7, "https://instagram.com/brand")] },
      { cuid: "c", items: [item(1, "https://instagram.com/brand2")] },
    ];
    expect(
      profileStats(["instagram.com/brand", "facebook.com/x"], entries),
    ).toEqual([
      { url: "instagram.com/brand", serpCount: 2, bestRank: 2 },
      { url: "facebook.com/x", serpCount: 0, bestRank: null },
    ]);
  });
});

describe("profileSuggestions", () => {
  const options = {
    keys: ["50mmfreunde"],
    saved: ["instagram.com/50mmfreunde"],
    ownDomain: "50mm-freunde.de",
  };

  it("ranks by SERP count then rank, excludes saved, own domain and non-matches", () => {
    const entries: SerpEntry[] = [
      {
        cuid: "a",
        items: [
          item(3, "https://pinterest.de/50mmfreunde/", "Fotos"),
          item(4, "https://instagram.com/50mmfreunde", "x"),
          item(6, "https://facebook.com/other", "50mm freunde Fotografie"),
          item(7, "https://facebook.com/unrelated", "nope"),
          item(8, "https://50mm-freunde.de/x", "50mm freunde"),
        ],
      },
      {
        cuid: "b",
        items: [
          item(9, "https://pinterest.de/50mmfreunde/board", "Board"),
          item(1, "https://facebook.com/other", "50mm freunde Fotografie"),
        ],
      },
      { cuid: "c", items: [item(2, "https://pinterest.de/50mmfreunde", "")] },
    ];
    expect(profileSuggestions(entries, options)).toEqual([
      {
        url: "pinterest.de/50mmfreunde",
        label: "Pinterest",
        serpCount: 3,
        bestRank: 2,
        matchedIn: "address",
        matchedText: "50mmfreunde",
      },
      {
        url: "facebook.com/other",
        label: "Facebook",
        serpCount: 2,
        bestRank: 1,
        matchedIn: "title",
        matchedText: "50mm freunde",
      },
    ]);
  });

  it("caps at 10", () => {
    const entries: SerpEntry[] = [
      {
        cuid: "a",
        items: Array.from({ length: 15 }, (_, i) =>
          item(i + 1, `https://instagram.com/50mmfreunde${i}`),
        ),
      },
    ];
    expect(profileSuggestions(entries, { ...options, saved: [] })).toHaveLength(
      10,
    );
  });

  it("suggests nothing without usable brand keys", () => {
    expect(
      profileSuggestions(
        [{ cuid: "a", items: [item(1, "https://instagram.com/abc")] }],
        {
          ...options,
          keys: [],
        },
      ),
    ).toEqual([]);
  });
});
