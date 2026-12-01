import { describe, expect, it } from "vitest";
import {
  aggregateProjectPagePerformanceRows,
  aggregateProjectPages,
  canonicalProjectPageIdentities,
  classifyProjectPageLifecycle,
  classifySitemapState,
  createProjectPageResolver,
  filterProjectPagesByHttpStatus,
  resolveEquivalentProjectPageIdentities,
  sitemapIdentityKeys,
  summarizeProjectPages,
} from "../project-pages";

describe("createProjectPageResolver", () => {
  const canonical = {
    id: 138,
    cuid: "page_canonical",
    url: "https://50mm-freunde.de/hochzeit-rittergut-positz/",
    title: "Hochzeitsfotograf Rittergut Positz",
    canonicalUrl: "https://50mm-freunde.de/hochzeit-rittergut-positz/",
  };
  const wwwVariant = {
    id: 155,
    cuid: "page_www",
    url: "https://www.50mm-freunde.de/hochzeit-rittergut-positz/",
    title: "Hochzeitsfotograf Rittergut Positz",
    canonicalUrl: "https://50mm-freunde.de/hochzeit-rittergut-positz/",
  };

  it("resolves a www variant row to its canonical page", () => {
    const resolve = createProjectPageResolver([wwwVariant, canonical]);
    expect(resolve(wwwVariant.url)?.cuid).toBe("page_canonical");
  });

  it("matches across www and trailing slash when no variant row exists", () => {
    const resolve = createProjectPageResolver([canonical]);
    expect(
      resolve("https://www.50mm-freunde.de/hochzeit-rittergut-positz")?.cuid,
    ).toBe("page_canonical");
  });

  it("prefers the page at the canonical URL over an old slug redirecting to it", () => {
    const oldSlug = {
      id: 67,
      cuid: "page_old_slug",
      url: "https://50mm-freunde.de/hochzeit-auf-dem-rittergut-positz/",
      title: "Hochzeitsfotograf Rittergut Positz",
      canonicalUrl: "https://50mm-freunde.de/hochzeit-rittergut-positz/",
      statusCode: 301,
    };
    const resolve = createProjectPageResolver([
      oldSlug,
      wwwVariant,
      { ...canonical, statusCode: 200 },
    ]);
    expect(resolve(wwwVariant.url)?.cuid).toBe("page_canonical");
    expect(resolve(oldSlug.url)?.cuid).toBe("page_canonical");
  });

  it("returns undefined for a URL with no page", () => {
    const resolve = createProjectPageResolver([canonical]);
    expect(resolve("https://50mm-freunde.de/unbekannt/")).toBeUndefined();
  });
});

describe("aggregateProjectPages", () => {
  it("uses the discovered page cuid as the stable page identifier", () => {
    const pages = aggregateProjectPages(
      [
        {
          pageUrl: "https://50mm-freunde.de/",
          clicks: 12,
          impressions: 300,
          position: 20,
        },
        {
          pageUrl: "https://50mm-freunde.de/",
          clicks: 6,
          impressions: 390,
          position: 36.45,
        },
      ],
      [{ id: 1, cuid: "page-cuid-home", url: "https://50mm-freunde.de/" }],
    );

    expect(pages).toEqual([
      {
        id: "page-cuid-home",
        url: "https://50mm-freunde.de/",
        clicks: 18,
        impressions: 690,
        ctr: 2.61,
        position: 29.3,
      },
    ]);
  });

  it("does not emit page rows without a discovered page cuid", () => {
    expect(
      aggregateProjectPages(
        [
          {
            pageUrl: "https://50mm-freunde.de/not-discovered/",
            clicks: 1,
            impressions: 10,
            position: 5,
          },
        ],
        [],
      ),
    ).toEqual([]);
  });

  it("uses page id before url matching", () => {
    const pages = aggregateProjectPages(
      [
        {
          pageId: 42,
          pageUrl: "https://50mm-freunde.de/canonical-variant/",
          clicks: 1,
          impressions: 10,
          position: 5,
        },
      ],
      [
        {
          id: 42,
          cuid: "page-cuid-canonical",
          url: "https://50mm-freunde.de/",
        },
      ],
    );

    expect(pages[0]?.id).toBe("page-cuid-canonical");
  });

  it("groups root URL query variants into the discovered root page", () => {
    const pages = aggregateProjectPages(
      [
        {
          pageUrl: "https://50mm-freunde.de/",
          clicks: 2,
          impressions: 100,
          position: 10,
        },
        {
          pageUrl: "http://50mm-freunde.de/?pk_campaign=GoogleBusiness",
          clicks: 3,
          impressions: 50,
          position: 8,
        },
      ],
      [
        {
          id: 1,
          cuid: "page-cuid-home",
          url: "https://50mm-freunde.de/",
        },
        {
          id: 2,
          cuid: "page-cuid-campaign",
          url: "http://50mm-freunde.de/?pk_campaign=GoogleBusiness",
        },
      ],
    );

    expect(pages).toEqual([
      {
        id: "page-cuid-home",
        url: "https://50mm-freunde.de/",
        clicks: 5,
        impressions: 150,
        ctr: 3.33,
        position: 9.33,
      },
    ]);
  });

  it("groups root URL query variants by root URL even when page id points to the variant", () => {
    const pages = aggregateProjectPages(
      [
        {
          pageId: 2,
          pageUrl: "http://50mm-freunde.de/?pk_campaign=GoogleBusiness",
          clicks: 3,
          impressions: 50,
          position: 8,
        },
      ],
      [
        {
          id: 1,
          cuid: "page-cuid-home",
          url: "https://50mm-freunde.de/",
        },
        {
          id: 2,
          cuid: "page-cuid-campaign",
          url: "http://50mm-freunde.de/?pk_campaign=GoogleBusiness",
        },
      ],
    );

    expect(pages[0]?.id).toBe("page-cuid-home");
    expect(pages[0]?.url).toBe("https://50mm-freunde.de/");
  });

  it("groups trailing-slash and slashless page URL variants into the canonical page", () => {
    const pages = aggregateProjectPages(
      [
        {
          pageUrl:
            "https://50mm-freunde.de/story/hochzeit-im-kreuzgewoelbe-schoengleina",
          clicks: 2,
          impressions: 86,
          position: 7.3,
        },
        {
          pageUrl:
            "https://50mm-freunde.de/story/hochzeit-im-kreuzgewoelbe-schoengleina/",
          clicks: 2,
          impressions: 41,
          position: 7.6,
        },
      ],
      [
        {
          id: 1,
          cuid: "page-cuid-story-canonical",
          url: "https://50mm-freunde.de/story/hochzeit-im-kreuzgewoelbe-schoengleina/",
        },
        {
          id: 2,
          cuid: "page-cuid-story-slashless",
          url: "https://50mm-freunde.de/story/hochzeit-im-kreuzgewoelbe-schoengleina",
        },
      ],
    );

    expect(pages).toEqual([
      {
        id: "page-cuid-story-canonical",
        url: "https://50mm-freunde.de/story/hochzeit-im-kreuzgewoelbe-schoengleina/",
        clicks: 4,
        impressions: 127,
        ctr: 3.15,
        position: 7.4,
      },
    ]);
  });

  it("groups pages by canonical tag URL before using URL-shape fallback", () => {
    const pages = aggregateProjectPages(
      [
        {
          pageUrl:
            "https://50mm-freunde.de/hochzeit-im-kreuzgewoelbe-schoengleina/",
          clicks: 2,
          impressions: 86,
          position: 7.3,
        },
        {
          pageUrl:
            "https://50mm-freunde.de/story/hochzeit-im-kreuzgewoelbe-schoengleina/",
          clicks: 2,
          impressions: 41,
          position: 7.6,
        },
      ],
      [
        {
          id: 1,
          cuid: "page-cuid-story-canonical",
          url: "https://50mm-freunde.de/story/hochzeit-im-kreuzgewoelbe-schoengleina/",
          canonicalUrl:
            "https://50mm-freunde.de/story/hochzeit-im-kreuzgewoelbe-schoengleina/",
        },
        {
          id: 2,
          cuid: "page-cuid-story-slashless",
          url: "https://50mm-freunde.de/hochzeit-im-kreuzgewoelbe-schoengleina/",
          canonicalUrl:
            "https://50mm-freunde.de/story/hochzeit-im-kreuzgewoelbe-schoengleina/",
        },
      ],
    );

    expect(pages).toEqual([
      {
        id: "page-cuid-story-canonical",
        url: "https://50mm-freunde.de/story/hochzeit-im-kreuzgewoelbe-schoengleina/",
        clicks: 4,
        impressions: 127,
        ctr: 3.15,
        position: 7.4,
      },
    ]);
  });

  it("includes the discovered page http status code on page rows", () => {
    const pages = aggregateProjectPages(
      [
        {
          pageId: 7,
          pageUrl: "https://50mm-freunde.de/missing/",
          clicks: 2,
          impressions: 20,
          position: 12,
        },
      ],
      [
        {
          id: 7,
          cuid: "page-cuid-missing",
          url: "https://50mm-freunde.de/missing/",
          statusCode: 404,
        },
      ],
    );

    expect(pages[0]?.statusCode).toBe(404);
  });

  it("includes the discovered page title on page rows", () => {
    const pages = aggregateProjectPages(
      [
        {
          pageId: 7,
          pageUrl: "https://50mm-freunde.de/babybauchshooting-jena/",
          clicks: 2,
          impressions: 20,
          position: 12,
        },
      ],
      [
        {
          id: 7,
          cuid: "page-cuid-babybauch",
          url: "https://50mm-freunde.de/babybauchshooting-jena/",
          title: "Babybauchshooting in Jena",
        },
      ],
    );

    expect(pages[0]?.title).toBe("Babybauchshooting in Jena");
  });

  it("summarizes top 10 pages from aggregated ranking positions", () => {
    const pages = aggregateProjectPages(
      [
        {
          pageId: 1,
          pageUrl: "https://50mm-freunde.de/top-10/",
          clicks: 8,
          impressions: 80,
          position: 9.8,
        },
        {
          pageId: 2,
          pageUrl: "https://50mm-freunde.de/outside-top-10/",
          clicks: 4,
          impressions: 40,
          position: 10.2,
        },
      ],
      [
        {
          id: 1,
          cuid: "page-cuid-top-10",
          url: "https://50mm-freunde.de/top-10/",
          statusCode: 200,
        },
        {
          id: 2,
          cuid: "page-cuid-outside-top-10",
          url: "https://50mm-freunde.de/outside-top-10/",
          statusCode: 301,
        },
      ],
    );

    expect(
      summarizeProjectPages(pages, [
        {
          id: 1,
          cuid: "page-cuid-top-10",
          url: "https://50mm-freunde.de/top-10/",
          statusCode: 200,
        },
        {
          id: 2,
          cuid: "page-cuid-outside-top-10",
          url: "https://50mm-freunde.de/outside-top-10/",
          statusCode: 301,
        },
      ]),
    ).toMatchObject({
      top10Pages: 1,
      totalDiscoveredPages: 2,
    });
  });

  it("summarizes http status distribution across all discovered pages", () => {
    expect(
      summarizeProjectPages(
        [],
        [
          {
            id: 1,
            cuid: "page-cuid-ok",
            url: "https://50mm-freunde.de/",
            statusCode: 200,
          },
          {
            id: 2,
            cuid: "page-cuid-redirect",
            url: "https://50mm-freunde.de/redirect/",
            statusCode: 301,
          },
          {
            id: 3,
            cuid: "page-cuid-missing",
            url: "https://50mm-freunde.de/missing/",
            statusCode: 404,
          },
          {
            id: 4,
            cuid: "page-cuid-error",
            url: "https://50mm-freunde.de/error/",
            statusCode: 503,
          },
          {
            id: 5,
            cuid: "page-cuid-unknown",
            url: "https://50mm-freunde.de/unknown/",
            statusCode: null,
          },
        ],
      ),
    ).toEqual({
      top10Pages: 0,
      totalDiscoveredPages: 5,
      httpStatusDistribution: {
        "2xx": 1,
        "3xx": 1,
        "4xx": 1,
        "5xx": 1,
        unknown: 1,
      },
      // ADDITIVE (spec 6.3 finding 2). This call passes no `unattributed`, so
      // the default applies. That default has to be zeros and not omission:
      // the field is how a response says whether anything was dropped, and a
      // caller that cannot know must say "nothing measured", not stay silent.
      unattributed: { rows: 0, clicks: 0, impressions: 0 },
    });
  });

  it("adds discovered pages without performance rows when filtering by http status", () => {
    const pageIdentities = [
      {
        id: 1,
        cuid: "page-cuid-missing-with-data",
        url: "https://50mm-freunde.de/missing-with-data/",
        statusCode: 404,
      },
      {
        id: 2,
        cuid: "page-cuid-missing-without-data",
        url: "https://50mm-freunde.de/missing-without-data/",
        statusCode: 404,
      },
      {
        id: 3,
        cuid: "page-cuid-ok",
        url: "https://50mm-freunde.de/ok/",
        statusCode: 200,
      },
    ];
    const pages = aggregateProjectPages(
      [
        {
          pageId: 1,
          pageUrl: "https://50mm-freunde.de/missing-with-data/",
          clicks: 2,
          impressions: 20,
          position: 12,
        },
      ],
      pageIdentities,
    );

    expect(
      filterProjectPagesByHttpStatus(pages, pageIdentities, "4xx"),
    ).toEqual([
      {
        id: "page-cuid-missing-with-data",
        url: "https://50mm-freunde.de/missing-with-data/",
        statusCode: 404,
        clicks: 2,
        impressions: 20,
        ctr: 10,
        position: 12,
      },
      {
        id: "page-cuid-missing-without-data",
        url: "https://50mm-freunde.de/missing-without-data/",
        statusCode: 404,
        clicks: 0,
        impressions: 0,
        ctr: 0,
        position: 0,
      },
    ]);
  });

  it("coerces string SQL aggregate values before summing canonical page variants", () => {
    const pages = aggregateProjectPages(
      [
        {
          pageId: 1,
          pageUrl: "https://50mm-freunde.de/story",
          clicks: "2" as unknown as number,
          impressions: "7" as unknown as number,
          position: "10" as unknown as number,
        },
        {
          pageId: 2,
          pageUrl: "https://50mm-freunde.de/story/",
          clicks: "10" as unknown as number,
          impressions: "408" as unknown as number,
          position: "20" as unknown as number,
        },
      ],
      [
        {
          id: 1,
          cuid: "page-story",
          url: "https://50mm-freunde.de/story",
          canonicalUrl: "https://50mm-freunde.de/story/",
        },
        {
          id: 2,
          cuid: "page-story-slash",
          url: "https://50mm-freunde.de/story/",
          canonicalUrl: "https://50mm-freunde.de/story/",
        },
      ],
    );

    expect(pages).toEqual([
      {
        id: "page-story-slash",
        url: "https://50mm-freunde.de/story/",
        clicks: 12,
        impressions: 415,
        ctr: 2.89,
        position: 19.83,
      },
    ]);
  });
});

describe("aggregateProjectPagePerformanceRows", () => {
  it("groups canonical page variants before calculating overview trend rows", () => {
    const pages = aggregateProjectPagePerformanceRows(
      [
        {
          pageId: 1,
          pageUrl: "https://50mm-freunde.de/",
          clicks: 18,
          impressions: 684,
          position: 29.3,
          recentWeightedPositionTotal: 260,
          recentWeightTotal: 10,
          previousWeightedPositionTotal: 270,
          previousWeightTotal: 10,
        },
        {
          pageId: 2,
          pageUrl: "http://50mm-freunde.de/?pk_campaign=GoogleBusiness",
          clicks: 2,
          impressions: 100,
          position: 10.6,
          recentWeightedPositionTotal: 50,
          recentWeightTotal: 5,
          previousWeightedPositionTotal: 80,
          previousWeightTotal: 5,
        },
      ],
      [
        {
          id: 1,
          cuid: "page-cuid-home",
          url: "https://50mm-freunde.de/",
        },
        {
          id: 2,
          cuid: "page-cuid-campaign",
          url: "http://50mm-freunde.de/?pk_campaign=GoogleBusiness",
        },
      ],
    );

    expect(pages).toEqual([
      {
        id: "page-cuid-home",
        url: "https://50mm-freunde.de/",
        clicks: 20,
        impressions: 784,
        ctr: 0.0255,
        position: 26.91,
        change: 2.7,
      },
    ]);
  });
});

describe("resolveEquivalentProjectPageIdentities", () => {
  it("returns root URL variants for a selected tracking URL page", () => {
    const rootPage = {
      id: 1,
      cuid: "page-cuid-home",
      url: "https://50mm-freunde.de/",
    };
    const campaignPage = {
      id: 2,
      cuid: "page-cuid-campaign",
      url: "http://50mm-freunde.de/?pk_campaign=GoogleBusiness",
    };
    const childPage = {
      id: 3,
      cuid: "page-cuid-child",
      url: "https://50mm-freunde.de/fotos/",
    };

    expect(
      resolveEquivalentProjectPageIdentities(campaignPage, [
        rootPage,
        campaignPage,
        childPage,
      ]),
    ).toEqual([rootPage, campaignPage]);
  });

  it("returns trailing-slash and slashless variants for a selected story page", () => {
    const canonicalPage = {
      id: 1,
      cuid: "page-cuid-story-canonical",
      url: "https://50mm-freunde.de/story/hochzeit-im-kreuzgewoelbe-schoengleina/",
    };
    const slashlessPage = {
      id: 2,
      cuid: "page-cuid-story-slashless",
      url: "https://50mm-freunde.de/story/hochzeit-im-kreuzgewoelbe-schoengleina",
    };
    const otherPage = {
      id: 3,
      cuid: "page-cuid-other",
      url: "https://50mm-freunde.de/story/herbsthochzeit-paradiescafe-jena/",
    };

    expect(
      resolveEquivalentProjectPageIdentities(slashlessPage, [
        canonicalPage,
        slashlessPage,
        otherPage,
      ]),
    ).toEqual([canonicalPage, slashlessPage]);
  });

  it("returns variants that share a canonical tag URL", () => {
    const canonicalPage = {
      id: 1,
      cuid: "page-cuid-story-canonical",
      url: "https://50mm-freunde.de/story/hochzeit-im-kreuzgewoelbe-schoengleina/",
      canonicalUrl:
        "https://50mm-freunde.de/story/hochzeit-im-kreuzgewoelbe-schoengleina/",
    };
    const slashlessPage = {
      id: 2,
      cuid: "page-cuid-story-slashless",
      url: "https://50mm-freunde.de/hochzeit-im-kreuzgewoelbe-schoengleina/",
      canonicalUrl:
        "https://50mm-freunde.de/story/hochzeit-im-kreuzgewoelbe-schoengleina/",
    };
    const otherPage = {
      id: 3,
      cuid: "page-cuid-other",
      url: "https://50mm-freunde.de/story/herbsthochzeit-paradiescafe-jena/",
      canonicalUrl:
        "https://50mm-freunde.de/story/herbsthochzeit-paradiescafe-jena/",
    };

    expect(
      resolveEquivalentProjectPageIdentities(slashlessPage, [
        canonicalPage,
        slashlessPage,
        otherPage,
      ]),
    ).toEqual([canonicalPage, slashlessPage]);
  });
});

describe("canonicalProjectPageIdentities", () => {
  it("deduplicates trailing-slash and slashless variants for page pickers", () => {
    const slashlessPage = {
      id: 2,
      cuid: "page-cuid-story-slashless",
      url: "https://50mm-freunde.de/familiengeschichten",
      title: "Familiengeschichten",
    };
    const canonicalPage = {
      id: 1,
      cuid: "page-cuid-story-canonical",
      url: "https://50mm-freunde.de/familiengeschichten/",
      title: "Familiengeschichten | 50mm freunde",
    };
    const otherPage = {
      id: 3,
      cuid: "page-cuid-other",
      url: "https://50mm-freunde.de/story/familienzuwachs/",
      title: "Familienzuwachs am Steinkreuz",
    };

    expect(
      canonicalProjectPageIdentities([slashlessPage, canonicalPage, otherPage]),
    ).toEqual([canonicalPage, otherPage]);
  });
});

describe("classifyProjectPageLifecycle", () => {
  it("classifies a 2xx status as existing, regardless of sitemap membership", () => {
    expect(classifyProjectPageLifecycle(200, false)).toBe("existing");
    expect(classifyProjectPageLifecycle(200, true)).toBe("existing");
  });

  it.each([301, 302, 307, 308])(
    "classifies an unlisted %i as redirected, not unreachable",
    (status) => {
      expect(classifyProjectPageLifecycle(status, false)).toBe("redirected");
    },
  );

  it("classifies 4xx/5xx without a live sitemap membership as virtual", () => {
    expect(classifyProjectPageLifecycle(404, false)).toBe("virtual");
    expect(classifyProjectPageLifecycle(500, false)).toBe("virtual");
  });

  it("rescues a non-2xx status to existing when sitemap membership is live", () => {
    expect(classifyProjectPageLifecycle(404, true)).toBe("existing");
    expect(classifyProjectPageLifecycle(500, true)).toBe("existing");
    expect(classifyProjectPageLifecycle(301, true)).toBe("existing");
  });

  it("classifies a never-crawled page (null status) with no sitemap membership as pending", () => {
    expect(classifyProjectPageLifecycle(null, false)).toBe("pending");
    expect(classifyProjectPageLifecycle(undefined, false)).toBe("pending");
  });

  it("classifies a never-crawled page with a live sitemap membership as existing", () => {
    expect(classifyProjectPageLifecycle(null, true)).toBe("existing");
  });
});

describe("classifySitemapState", () => {
  const classify = (
    page: Parameters<typeof classifySitemapState>[0],
    live: string[],
  ) => classifySitemapState(page, new Set(live), sitemapIdentityKeys(live));

  const url = "https://example.com/old";

  it("is listed when the page itself is in a sitemap", () => {
    expect(classify({ url, statusCode: 200 }, [url])).toBe("listed");
  });

  it("is listed for a redirect whose own URL is listed", () => {
    expect(
      classify({ url, statusCode: 301, finalUrl: "https://example.com/new" }, [
        url,
      ]),
    ).toBe("listed");
  });

  it("credits a redirect whose target is listed", () => {
    expect(
      classify({ url, statusCode: 301, finalUrl: "https://example.com/new" }, [
        "https://example.com/new",
      ]),
    ).toBe("redirect-target-listed");
  });

  it("matches the target across a trailing slash", () => {
    expect(
      classify({ url, statusCode: 308, finalUrl: "https://example.com/new" }, [
        "https://example.com/new/",
      ]),
    ).toBe("redirect-target-listed");
    expect(
      classify({ url, statusCode: 302, finalUrl: "https://example.com/new/" }, [
        "https://example.com/new",
      ]),
    ).toBe("redirect-target-listed");
  });

  it("is missing when the target is not listed", () => {
    expect(
      classify({ url, statusCode: 301, finalUrl: "https://example.com/new" }, [
        "https://example.com/other",
      ]),
    ).toBe("missing");
  });

  it("is missing for a redirect without a final URL", () => {
    expect(
      classify({ url, statusCode: 301 }, ["https://example.com/new"]),
    ).toBe("missing");
    expect(
      classify({ url, statusCode: 301, finalUrl: url }, [
        "https://example.com/old/",
      ]),
    ).toBe("missing");
  });

  it("is missing for an unlisted page that does not redirect", () => {
    expect(
      classify({ url, statusCode: 200, finalUrl: "https://example.com/new" }, [
        "https://example.com/new",
      ]),
    ).toBe("missing");
  });
});
