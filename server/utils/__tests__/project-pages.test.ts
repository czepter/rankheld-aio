import { performance } from "node:perf_hooks";
import { describe, expect, it } from "vitest";
import {
  aggregateProjectPagePerformanceRows,
  aggregateProjectPages,
  canonicalProjectPageIdentities,
  classifyProjectPageLifecycle,
  classifySitemapState,
  createProjectPageCanonicalResolver,
  createProjectPageResolver,
  filterProjectPagesByHttpStatus,
  pageIdentityKey,
  resolveCanonicalProjectPageIdentity,
  resolveEquivalentProjectPageIdentities,
  sitemapIdentityKeys,
  summarizeProjectPages,
  type DailyProjectPagePerformanceRow,
  type ProjectPageIdentity,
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

describe("createProjectPageCanonicalResolver parity and scaling", () => {
  function naiveIsClean(value: string) {
    try {
      const parsed = new URL(value);
      return (
        pageIdentityKey(value) !== null &&
        parsed.search === "" &&
        parsed.hash === ""
      );
    } catch {
      return false;
    }
  }

  function naiveUsesHttps(value: string) {
    try {
      return new URL(value).protocol === "https:";
    } catch {
      return false;
    }
  }

  function naiveHasTrailingSlash(value: string) {
    try {
      const parsed = new URL(value);
      return parsed.pathname !== "/" && parsed.pathname.endsWith("/");
    } catch {
      return false;
    }
  }

  function naivePreferred(
    current: ProjectPageIdentity | undefined,
    candidate: ProjectPageIdentity,
  ): ProjectPageIdentity {
    if (!current) return candidate;

    const candidateClean = naiveIsClean(candidate.url);
    const currentClean = naiveIsClean(current.url);
    if (candidateClean !== currentClean) {
      return candidateClean ? candidate : current;
    }

    const candidateHttps = naiveUsesHttps(candidate.url);
    const currentHttps = naiveUsesHttps(current.url);
    if (candidateHttps !== currentHttps) {
      return candidateHttps ? candidate : current;
    }

    const candidateSlash = naiveHasTrailingSlash(candidate.url);
    const currentSlash = naiveHasTrailingSlash(current.url);
    if (candidateSlash !== currentSlash) {
      return candidateSlash ? candidate : current;
    }

    return candidate.id < current.id ? candidate : current;
  }

  function naiveEquivalenceKeys(page: ProjectPageIdentity): Set<string> {
    const canonicalKey =
      (page.canonicalUrl ? pageIdentityKey(page.canonicalUrl) : null) ??
      pageIdentityKey(page.url);
    return new Set(
      [canonicalKey, pageIdentityKey(page.url)].filter((key): key is string =>
        Boolean(key),
      ),
    );
  }

  function naiveResolveEquivalent(
    selectedPage: ProjectPageIdentity,
    pageIdentities: ProjectPageIdentity[],
  ): ProjectPageIdentity[] {
    const selectedKeys = naiveEquivalenceKeys(selectedPage);
    if (selectedKeys.size === 0) return [selectedPage];
    return pageIdentities.filter((page) => {
      for (const key of naiveEquivalenceKeys(page)) {
        if (selectedKeys.has(key)) return true;
      }
      return false;
    });
  }

  function naiveResolveCanonical(
    selectedPage: ProjectPageIdentity,
    pageIdentities: ProjectPageIdentity[],
  ): ProjectPageIdentity {
    return naiveResolveEquivalent(selectedPage, pageIdentities).reduce<
      ProjectPageIdentity | undefined
    >(naivePreferred, undefined)!;
  }

  function naiveCanonicalPages(
    pageIdentities: ProjectPageIdentity[],
  ): ProjectPageIdentity[] {
    const seen = new Set<number>();
    const result: ProjectPageIdentity[] = [];
    for (const page of pageIdentities) {
      if (seen.has(page.id)) continue;
      const variants = naiveResolveEquivalent(page, pageIdentities);
      for (const variant of variants) {
        seen.add(variant.id);
      }
      result.push(
        variants.reduce<ProjectPageIdentity | undefined>(
          naivePreferred,
          undefined,
        )!,
      );
    }
    return result;
  }

  const edgeCaseCorpus: ProjectPageIdentity[] = [
    // Root: clean https vs clean http vs dirty https query vs dirty http hash
    {
      id: 4,
      cuid: "root-http-query",
      url: "http://example.com/?utm_source=gmb",
    },
    {
      id: 3,
      cuid: "root-https-hash",
      url: "https://example.com/#top",
    },
    {
      id: 2,
      cuid: "root-http",
      url: "http://example.com/",
    },
    {
      id: 1,
      cuid: "root-https",
      url: "https://example.com/",
    },
    // www vs non-www linked via canonicalUrl
    {
      id: 10,
      cuid: "www-variant",
      url: "https://www.example.com/about/",
      canonicalUrl: "https://example.com/about/",
    },
    {
      id: 11,
      cuid: "non-www-slashless",
      url: "https://example.com/about",
      canonicalUrl: "https://example.com/about/",
    },
    {
      id: 12,
      cuid: "non-www-canonical",
      url: "https://example.com/about/",
      canonicalUrl: "https://example.com/about/",
    },
    // Standalone www (different host key without shared canonical)
    {
      id: 13,
      cuid: "www-only",
      url: "https://www.example.com/only-www/",
    },
    {
      id: 14,
      cuid: "non-www-only",
      url: "https://example.com/only-www/",
    },
    // Trailing slash vs slashless + http vs https tie-breaking
    {
      id: 20,
      cuid: "post-http-slash",
      url: "http://example.com/post/",
    },
    {
      id: 21,
      cuid: "post-https-noslash",
      url: "https://example.com/post",
    },
    {
      id: 22,
      cuid: "post-https-slash-higher-id",
      url: "https://example.com/post/",
    },
    {
      id: 19,
      cuid: "post-https-slash-lower-id",
      url: "https://example.com/post/",
    },
    // Dirty non-root paths: with and without canonicalUrl
    {
      id: 30,
      cuid: "dirty-no-canonical",
      url: "https://example.com/search?q=lens",
    },
    {
      id: 31,
      cuid: "dirty-hash-with-canonical",
      url: "https://example.com/guide#section-2",
      canonicalUrl: "https://example.com/guide/",
    },
    {
      id: 32,
      cuid: "guide-clean",
      url: "https://example.com/guide/",
    },
    // Invalid URLs (0 equivalence keys)
    {
      id: 40,
      cuid: "invalid-url",
      url: "not-a-valid-url",
    },
    {
      id: 41,
      cuid: "invalid-url-with-valid-canonical",
      url: "not-a-valid-url",
      canonicalUrl: "https://example.com/guide/",
    },
    // 2-hop chain A -> B -> C (must preserve 1-hop key-overlap, NOT union-find)
    {
      id: 50,
      cuid: "chain-a",
      url: "https://example.com/chain-a/",
      canonicalUrl: "https://example.com/chain-b/",
    },
    {
      id: 51,
      cuid: "chain-b",
      url: "https://example.com/chain-b/",
      canonicalUrl: "https://example.com/chain-c/",
    },
    {
      id: 52,
      cuid: "chain-c",
      url: "https://example.com/chain-c/",
      canonicalUrl: "https://example.com/chain-c/",
    },
    // Duplicate IDs (same id & flags -> first in array wins; same id & disjoint keys)
    {
      id: 60,
      cuid: "dup-first",
      url: "https://example.com/dup/",
      canonicalUrl: "https://example.com/dup-target/",
    },
    {
      id: 60,
      cuid: "dup-second-same-key",
      url: "https://example.com/dup/",
      canonicalUrl: "https://example.com/dup-target/",
    },
    {
      id: 60,
      cuid: "dup-third-disjoint",
      url: "https://example.com/dup-disjoint/",
    },
    // Duplicate IDs across two keys where order of appearance decides winner
    {
      id: 70,
      cuid: "tie-key-a",
      url: "https://example.com/tie-a/",
      canonicalUrl: "https://example.com/tie-a/",
    },
    {
      id: 70,
      cuid: "tie-key-b",
      url: "https://example.com/tie-b/",
      canonicalUrl: "https://example.com/tie-b/",
    },
    {
      id: 71,
      cuid: "tie-bridge",
      url: "http://example.com/tie-b",
      canonicalUrl: "https://example.com/tie-a/",
    },
  ];

  it.each([
    ["forward order", edgeCaseCorpus],
    ["reversed order", [...edgeCaseCorpus].reverse()],
  ])(
    "matches naive 1-hop equivalence and canonicalization bit-for-bit (%s)",
    (_label, corpus) => {
      const resolver = createProjectPageCanonicalResolver(corpus);

      expect(canonicalProjectPageIdentities(corpus)).toEqual(
        naiveCanonicalPages(corpus),
      );
      expect(resolver.canonicalPages()).toEqual(naiveCanonicalPages(corpus));

      for (const page of corpus) {
        const expectedEquivalent = naiveResolveEquivalent(page, corpus);
        const expectedCanonical = naiveResolveCanonical(page, corpus);

        expect(resolver.resolveEquivalent(page)).toEqual(expectedEquivalent);
        expect(resolver.resolveCanonical(page)).toEqual(expectedCanonical);
        expect(resolveEquivalentProjectPageIdentities(page, corpus)).toEqual(
          expectedEquivalent,
        );
        expect(resolveCanonicalProjectPageIdentity(page, corpus)).toEqual(
          expectedCanonical,
        );

        // Cloned object (not reference-equal to any entry in corpus)
        const clone: ProjectPageIdentity = { ...page };
        expect(resolver.resolveEquivalent(clone)).toEqual(expectedEquivalent);
        expect(resolver.resolveCanonical(clone)).toEqual(expectedCanonical);
      }

      // Page not in corpus whose keys match nothing
      const orphan: ProjectPageIdentity = {
        id: 999,
        cuid: "orphan",
        url: "https://example.com/does-not-exist/",
      };
      expect(resolver.resolveEquivalent(orphan)).toEqual(
        naiveResolveEquivalent(orphan, corpus),
      );
      expect(resolver.resolveCanonical(orphan)).toEqual(
        naiveResolveCanonical(orphan, corpus),
      );
    },
  );

  it("canonicalizes and aggregates 2,000 pages x 2,000 rows in linear time", () => {
    const count = 2000;
    const identities: ProjectPageIdentity[] = [];
    const rows: DailyProjectPagePerformanceRow[] = [];

    for (let i = 0; i < count; i++) {
      const group = Math.floor(i / 2);
      const isVariant = i % 2 === 1;
      const canonicalUrl = `https://example.com/blog/post-${group}/`;
      const url = isVariant
        ? group % 3 === 0
          ? `http://example.com/blog/post-${group}`
          : `https://example.com/blog/post-${group}`
        : canonicalUrl;

      identities.push({
        id: i + 1,
        cuid: `page_${i + 1}`,
        url,
        canonicalUrl,
        statusCode: isVariant ? 301 : 200,
      });
      rows.push({
        pageId: i + 1,
        pageUrl: url,
        clicks: (i % 50) + 1,
        impressions: ((i % 50) + 1) * 10,
        position: 5 + (i % 20),
        recentWeightedPositionTotal: 50,
        recentWeightTotal: 10,
        previousWeightedPositionTotal: 60,
        previousWeightTotal: 10,
      });
    }

    const start = performance.now();
    const canonical = canonicalProjectPageIdentities(identities);
    const aggregated = aggregateProjectPagePerformanceRows(rows, identities);
    const elapsedMs = performance.now() - start;

    expect(canonical).toHaveLength(1000);
    expect(aggregated).toHaveLength(1000);
    expect(canonical.every((page) => page.url.startsWith("https://"))).toBe(
      true,
    );
    expect(canonical.every((page) => page.url.endsWith("/"))).toBe(true);
    expect(aggregated[0]?.change).toBe(1);
    // Naive O(N^2) / O(M*N) takes >4,000 ms on 2,000 x 2,000; linear runs in ~20 ms.
    expect(elapsedMs).toBeLessThan(1000);
  });
});
