import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { db } from "#server/db";
import {
  dataforseoLocations,
  gscDailyQuery,
  providerCostEntries,
  providerResponseCache,
  researchSearches,
  user,
} from "#server/db/schema.postgres";
import { getRedis } from "#server/infra/redis";
import {
  setDataForSeoTransport,
  type DataForSeoTransport,
} from "#server/infra/provider/dataforseo-http";
import {
  makeDailyQuery,
  makeGscProperty,
  makeProject,
  makeSerpKeyword,
  makeTrackedCompetitor,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const { setProjectSpendLimit } =
  await import("#server/services/spend/project-spend");
const domain = await import("../domain");
const exporter = await import("../domain-export");
const history = await import("../history");

type Sent = { path: string; body: Record<string, unknown> };

let sent: Sent[] = [];
/** Items a ranked_keywords call returns; default: `count` generated rows. */
let keywordItems: (body: Record<string, unknown>) => unknown[];
let pageItems: (body: Record<string, unknown>) => unknown[];
let overviewItems: unknown[] | null;

const DE = 2276;
const JENA = 1003846;

function keywordItem(
  keyword: string,
  i: number,
  over: Record<string, unknown> = {},
) {
  return {
    keyword_data: {
      keyword,
      keyword_info: { search_volume: 1000 - i, cpc: 0.5 },
      keyword_properties: { keyword_difficulty: 30 + i },
    },
    ranked_serp_element: {
      serp_item: {
        rank_group: i + 1,
        etv: 500 - i,
        url: `https://example.org/p${i}`,
      },
    },
    ...over,
  };
}

function wrap(items: unknown[] | null, total: number | null, cost: number) {
  return {
    status_code: 20000,
    cost,
    tasks: [
      {
        id: `task-${sent.length}`,
        status_code: 20000,
        cost,
        result: [
          { total_count: total, items_count: items?.length ?? 0, items },
        ],
      },
    ],
  };
}

const transport: DataForSeoTransport = async (request) => {
  const path = new URL(request.url).pathname;
  const body = (
    JSON.parse(request.body ?? "[]") as Record<string, unknown>[]
  )[0]!;
  sent.push({ path, body });

  if (path.endsWith("/domain_rank_overview/live")) {
    return {
      status: 200,
      json: wrap(overviewItems, overviewItems?.length ?? 0, 0.01212),
    };
  }
  if (path.endsWith("/ranked_keywords/live")) {
    const items = keywordItems(body);
    return {
      status: 200,
      json: wrap(items, 4812, 0.012 + 0.00012 * items.length),
    };
  }
  if (path.endsWith("/relevant_pages/live")) {
    const items = pageItems(body);
    return {
      status: 200,
      json: wrap(items, 99, 0.012 + 0.00012 * items.length),
    };
  }
  throw new Error(`unexpected path ${path}`);
};

async function clearRedis() {
  const redis = getRedis();
  const keys = await redis.keys("provider:*");
  if (keys.length > 0) await redis.del(...keys);
}

async function setup(rootUrl = "https://example.com") {
  await db.insert(dataforseoLocations).values([
    {
      locationCode: DE,
      locationName: "Germany",
      countryIsoCode: "DE",
      locationType: "Country",
      defaultLanguageCode: "de",
      labsLanguageCodes: ["de", "en"],
    },
    {
      locationCode: JENA,
      locationName: "Jena,Thuringia,Germany",
      locationCodeParent: DE,
      countryIsoCode: "DE",
      locationType: "City",
      defaultLanguageCode: "de",
    },
  ]);
  const owner = await makeUser();
  const project = await makeProject({ userId: owner.id, rootUrl });
  return { owner, project };
}

const savedEnv = {
  login: process.env.DATAFORSEO_LOGIN,
  password: process.env.DATAFORSEO_PASSWORD,
};

beforeEach(async () => {
  sent = [];
  keywordItems = (body) =>
    Array.from({ length: Math.min(Number(body.limit), 3) }, (_, i) =>
      keywordItem(`hotel jena ${i}`, i),
    );
  pageItems = (body) =>
    Array.from({ length: Math.min(Number(body.limit), 2) }, (_, i) => ({
      page_address: `https://example.org/page-${i}`,
      metrics: { organic: { etv: 100 - i, count: 10 + i } },
    }));
  overviewItems = [{ metrics: { organic: { etv: 1234.5, count: 321 } } }];
  process.env.DATAFORSEO_LOGIN = "test-login";
  process.env.DATAFORSEO_PASSWORD = "test-password";
  setDataForSeoTransport(transport);
  await clearRedis();
});

afterEach(() => {
  setDataForSeoTransport(null);
  for (const [name, value] of [
    ["DATAFORSEO_LOGIN", savedEnv.login],
    ["DATAFORSEO_PASSWORD", savedEnv.password],
  ] as const) {
    if (value === undefined) Reflect.deleteProperty(process.env, name);
    else process.env[name] = value;
  }
});

const req = (over: Record<string, unknown> = {}) => ({
  target: "example.org",
  locationCode: DE,
  languageCode: "de",
  ...over,
});

describeIntegration("domain research", () => {
  describe("overview", () => {
    it("asks the provider for the host with subdomains whatever the scope and reads the totals", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();

        const result = await domain.getDomainOverview(
          owner.id,
          project.cuid,
          req({ target: "https://www.example.org/blog/", scope: "folder" }),
        );

        expect(sent).toHaveLength(1);
        expect(sent[0]!.path).toBe(
          "/v3/dataforseo_labs/google/domain_rank_overview/live",
        );
        expect(sent[0]!.body).toEqual({
          target: "example.org",
          location_code: DE,
          language_code: "de",
          limit: 1,
        });
        expect(result).toMatchObject({
          target: { host: "example.org", path: "/blog/", scope: "folder" },
          totalsScope: "subdomains",
          estimatedTraffic: 1234.5,
          organicKeywords: 321,
          hasData: true,
          isOwnDomain: false,
          isCompetitor: false,
          cached: false,
        });
        expect(result.costUsd).toBeCloseTo(0.01212, 8);
        expect(result.searchCuid).toEqual(expect.any(String));
      });
    });

    it("shows no figures for a domain without data", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        overviewItems = null;

        const result = await domain.getDomainOverview(
          owner.id,
          project.cuid,
          req(),
        );

        expect(result).toMatchObject({
          hasData: false,
          estimatedTraffic: null,
          organicKeywords: null,
        });
      });
    });

    it("treats an overview with zero keywords as no data, not as zeros", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        overviewItems = [{ metrics: { organic: { etv: 0, count: 0 } } }];

        const result = await domain.getDomainOverview(
          owner.id,
          project.cuid,
          req(),
        );

        expect(result.hasData).toBe(false);
        expect(result.organicKeywords).toBeNull();
      });
    });

    it("flags the own domain, also below it, and a domain already on the board", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup("https://www.example.com");
        await makeTrackedCompetitor({
          projectId: project.id,
          domain: "example.org",
        });

        const own = await domain.getDomainOverview(
          owner.id,
          project.cuid,
          req({ target: "shop.example.com" }),
        );
        const foreign = await domain.getDomainOverview(
          owner.id,
          project.cuid,
          req(),
        );

        expect(own).toMatchObject({ isOwnDomain: true, isCompetitor: false });
        expect(foreign).toMatchObject({
          isOwnDomain: false,
          isCompetitor: true,
        });
      });
    });

    it("serves the same request within 12 h from the cache: one call, a free cached ledger entry", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();

        const first = await domain.getDomainOverview(
          owner.id,
          project.cuid,
          req(),
        );
        const second = await domain.getDomainOverview(
          owner.id,
          project.cuid,
          req({ target: "WWW.Example.org" }),
        );

        expect(sent).toHaveLength(1);
        expect(first.cached).toBe(false);
        expect(second).toMatchObject({
          cached: true,
          costUsd: 0,
          estimatedTraffic: 1234.5,
        });
        const entries = await db.select().from(providerCostEntries);
        expect(entries).toHaveLength(2);
        expect(entries.every((e) => e.feature === "domain_research")).toBe(
          true,
        );
        expect(entries.filter((e) => e.cached)).toHaveLength(1);
        expect(entries.find((e) => e.cached)!.costUsd).toBe(0);
      });
    });

    it("resolves a city to its country: the provider's research data is per country", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();

        const result = await domain.getDomainOverview(
          owner.id,
          project.cuid,
          req({ locationCode: JENA }),
        );

        expect(sent[0]!.body.location_code).toBe(DE);
        expect(result.market).toMatchObject({
          locationCode: JENA,
          nationalLocationCode: DE,
          isLocal: true,
        });
      });
    });
  });

  describe("keywords", () => {
    it("sends the page, sort and filters to the provider and reads the rows", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();

        const result = await domain.listDomainKeywords(
          owner.id,
          project.cuid,
          req({
            sort: { key: "volume", dir: "desc" },
            filters: { volume: { min: 100 }, include: ["hotel"] },
            search: "jena",
            page: 2,
            pageSize: 100,
          }),
        );

        expect(sent).toHaveLength(1);
        expect(sent[0]!.path).toBe(
          "/v3/dataforseo_labs/google/ranked_keywords/live",
        );
        expect(sent[0]!.body).toMatchObject({
          target: "example.org",
          item_types: ["organic"],
          order_by: ["keyword_data.keyword_info.search_volume,desc"],
          limit: 100,
          offset: 100,
        });
        expect(sent[0]!.body.filters).toEqual([
          ["keyword_data.keyword", "ilike", "%hotel%"],
          "and",
          ["keyword_data.keyword", "ilike", "%jena%"],
          "and",
          ["keyword_data.keyword_info.search_volume", ">=", 100],
        ]);
        expect(result).toMatchObject({
          total: 4812,
          page: 2,
          pageSize: 100,
          cached: false,
        });
        expect(result.rows[0]).toEqual({
          keyword: "hotel jena 0",
          rank: 1,
          volume: 1000,
          estimatedTraffic: 500,
          cpc: 0.5,
          rankingUrl: "https://example.org/p0",
          difficulty: 30,
          tracked: false,
          saved: false,
        });
        expect(result.costUsd).toBeCloseTo(0.012 + 0.00012 * 3, 8);
      });
    });

    it.each([
      ["subdomains", "example.org", null],
      ["domain", "example.org", "^https?://(www\\.)?example\\.org([/?#].*)?$"],
      [
        "folder",
        "example.org/blog/",
        "^https?://(www\\.)?example\\.org/blog([/?#].*)?$",
      ],
      [
        "url",
        "example.org/blog/post?x=1#top",
        "^https?://(www\\.)?example\\.org/blog/post/?([?#].*)?$",
      ],
    ])(
      "restricts scope %s in the request sent",
      async (scope, target, pattern) => {
        await withCleanDb(async () => {
          const { owner, project } = await setup();

          await domain.listDomainKeywords(
            owner.id,
            project.cuid,
            req({ target, scope }),
          );

          const filters = sent[0]!.body.filters;
          if (pattern === null) expect(filters).toBeUndefined();
          else
            expect(filters).toEqual([
              "ranked_serp_element.serp_item.url",
              "regex",
              pattern,
            ]);
          expect(sent[0]!.body.target).toBe("example.org");
        });
      },
    );

    it("answers the same page, filter and sort from the cache and every other combination with a call", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const input = req({
          sort: { key: "rank", dir: "asc" },
          page: 1,
          pageSize: 50,
        });

        const first = await domain.listDomainKeywords(
          owner.id,
          project.cuid,
          input,
        );
        const again = await domain.listDomainKeywords(
          owner.id,
          project.cuid,
          input,
        );
        expect(sent).toHaveLength(1);
        expect(again).toMatchObject({ cached: true, costUsd: 0 });
        expect(again.rows).toEqual(first.rows);

        await domain.listDomainKeywords(owner.id, project.cuid, {
          ...input,
          page: 2,
        });
        await domain.listDomainKeywords(owner.id, project.cuid, {
          ...input,
          pageSize: 100,
        });
        await domain.listDomainKeywords(owner.id, project.cuid, {
          ...input,
          sort: { key: "cpc", dir: "desc" },
        });
        await domain.listDomainKeywords(owner.id, project.cuid, {
          ...input,
          filters: { rank: { max: 10 } },
        });
        expect(sent).toHaveLength(5);
      });
    });

    it("marks keywords the project tracks in the market and leaves missing metrics empty", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const unit = await makeSerpKeyword({
          keyword: "hotel jena 1",
          normalizedKeyword: "hotel jena 1",
          locationCode: DE,
          languageCode: "de",
          device: "mobile",
        });
        await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: unit.id,
          keyword: "hotel jena 1",
          normalizedKeyword: "hotel jena 1",
        });
        const other = await makeSerpKeyword({
          keyword: "hotel jena 2",
          normalizedKeyword: "hotel jena 2",
          locationCode: 2840,
          languageCode: "en",
        });
        await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: other.id,
          keyword: "hotel jena 2",
          normalizedKeyword: "hotel jena 2",
        });
        keywordItems = () => [
          keywordItem("Hotel Jena 1", 1),
          keywordItem("hotel jena 2", 2),
          {
            keyword_data: {
              keyword: "hotel jena 3",
              keyword_info: { search_volume: 0 },
            },
            ranked_serp_element: { serp_item: { rank_group: 4 } },
          },
        ];

        const result = await domain.listDomainKeywords(
          owner.id,
          project.cuid,
          req(),
        );

        expect(result.rows.map((r) => [r.keyword, r.tracked])).toEqual([
          ["Hotel Jena 1", true],
          ["hotel jena 2", false],
          ["hotel jena 3", false],
        ]);
        expect(result.rows[2]).toMatchObject({
          volume: 0,
          estimatedTraffic: null,
          cpc: null,
          rankingUrl: null,
          difficulty: null,
        });
      });
    });
  });

  describe("pages", () => {
    it("sorts, filters and pages at the provider and reads address, traffic and keyword count", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();

        const result = await domain.listDomainPages(
          owner.id,
          project.cuid,
          req({
            target: "example.org/blog/",
            sort: { key: "keywordCount", dir: "desc" },
            filters: { traffic: { min: 5 } },
            search: "guide",
            pageSize: 200,
            page: 3,
          }),
        );

        expect(sent[0]!.path).toBe(
          "/v3/dataforseo_labs/google/relevant_pages/live",
        );
        expect(sent[0]!.body).toMatchObject({
          target: "example.org",
          order_by: ["metrics.organic.count,desc"],
          limit: 200,
          offset: 400,
        });
        expect(sent[0]!.body.filters).toEqual([
          [
            "page_address",
            "regex",
            "^https?://(www\\.)?example\\.org/blog([/?#].*)?$",
          ],
          "and",
          ["page_address", "regex", ".*guide.*"],
          "and",
          ["metrics.organic.etv", ">=", 5],
        ]);
        expect(result.rows).toEqual([
          {
            url: "https://example.org/page-0",
            estimatedTraffic: 100,
            keywordCount: 10,
          },
          {
            url: "https://example.org/page-1",
            estimatedTraffic: 99,
            keywordCount: 11,
          },
        ]);
        expect(result.total).toBe(99);
      });
    });
  });

  describe("input rules", () => {
    it.each([
      ["192.168.0.1", "ip_address"],
      ["[::1]", "ip_address"],
      ["https://user:pw@example.com", "credentials"],
      ["localhost", "invalid_domain"],
      ["exa mple.com", "invalid_domain"],
      ["ftp://example.com", "unsupported_scheme"],
      ["", "empty"],
    ])(
      "rejects target %j with %s and makes no provider call",
      async (target, reason) => {
        await withCleanDb(async () => {
          const { owner, project } = await setup();
          for (const call of [
            () =>
              domain.getDomainOverview(owner.id, project.cuid, req({ target })),
            () =>
              domain.listDomainKeywords(
                owner.id,
                project.cuid,
                req({ target }),
              ),
            () =>
              domain.listDomainPages(owner.id, project.cuid, req({ target })),
            () =>
              domain.estimateDomainRequest(owner.id, project.cuid, {
                ...req({ target }),
                kind: "overview",
              }),
          ]) {
            await expect(call()).rejects.toMatchObject({
              statusCode: 400,
              data: { code: "invalid_target", reason },
            });
          }
          expect(sent).toHaveLength(0);
        });
      },
    );

    it("accepts page sizes 50, 100 and 200 only", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        for (const pageSize of [0, 25, 51, 500]) {
          await expect(
            domain.listDomainKeywords(
              owner.id,
              project.cuid,
              req({ pageSize }),
            ),
          ).rejects.toMatchObject({
            statusCode: 400,
            data: { code: "invalid_page_size" },
          });
        }
        expect(sent).toHaveLength(0);
      });
    });

    it("refuses an unknown sort key and an inverted range", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await expect(
          domain.listDomainKeywords(
            owner.id,
            project.cuid,
            req({ sort: { key: "keywordCount", dir: "asc" } }),
          ),
        ).rejects.toMatchObject({
          statusCode: 400,
          data: { code: "invalid_sort" },
        });
        await expect(
          domain.listDomainPages(
            owner.id,
            project.cuid,
            req({ sort: { key: "volume", dir: "asc" } }),
          ),
        ).rejects.toMatchObject({
          statusCode: 400,
          data: { code: "invalid_sort" },
        });
        await expect(
          domain.listDomainKeywords(
            owner.id,
            project.cuid,
            req({ filters: { volume: { min: 10, max: 5 } } }),
          ),
        ).rejects.toMatchObject({
          statusCode: 400,
          data: { code: "invalid_filter" },
        });
        expect(sent).toHaveLength(0);
      });
    });

    it("refuses more conditions than the provider takes and names the limit", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const filters = {
          include: ["a", "b", "c"],
          volume: { min: 1, max: 2 },
          cpc: { min: 1, max: 2 },
          rank: { max: 10 },
        };
        // 8 conditions are fine on the provider's own target, 9 with a folder scope.
        await domain.listDomainKeywords(
          owner.id,
          project.cuid,
          req({ filters }),
        );
        sent = [];
        await expect(
          domain.listDomainKeywords(
            owner.id,
            project.cuid,
            req({ target: "example.org/blog/", filters }),
          ),
        ).rejects.toMatchObject({
          statusCode: 400,
          data: { code: "too_many_filters", count: 9, limit: 8 },
        });
        expect(sent).toHaveLength(0);
      });
    });
  });

  describe("estimate", () => {
    it("prices every kind, sends nothing and is 0 and cached once the answer is in the cache", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();

        const overview = await domain.estimateDomainRequest(
          owner.id,
          project.cuid,
          { ...req(), kind: "overview" },
        );
        const keywords = await domain.estimateDomainRequest(
          owner.id,
          project.cuid,
          { ...req(), kind: "keywords", pageSize: 200 },
        );
        const pages = await domain.estimateDomainRequest(
          owner.id,
          project.cuid,
          { ...req(), kind: "pages" },
        );
        expect(sent).toHaveLength(0);
        expect(overview).toMatchObject({
          expectedUsd: 0.01212,
          maxUsd: 0.01212,
          units: 1,
          cached: false,
          pricesAsOf: "2026-12-11",
        });
        expect(keywords).toMatchObject({
          expectedUsd: 0.036,
          maxUsd: 0.036,
          cached: false,
        });
        expect(pages.expectedUsd).toBe(0.018);

        await domain.listDomainKeywords(
          owner.id,
          project.cuid,
          req({ pageSize: 200 }),
        );
        const again = await domain.estimateDomainRequest(
          owner.id,
          project.cuid,
          { ...req(), kind: "keywords", pageSize: 200 },
        );
        expect(again).toMatchObject({
          expectedUsd: 0,
          maxUsd: 0,
          cached: true,
        });
        expect(await db.select().from(researchSearches)).toHaveLength(1);
      });
    });
  });

  describe("cost and limits", () => {
    it("refuses a maxCostUsd below the estimate and calls nothing", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        for (const call of [
          () =>
            domain.getDomainOverview(owner.id, project.cuid, req(), {
              maxCostUsd: 0.001,
            }),
          () =>
            domain.listDomainKeywords(owner.id, project.cuid, req(), {
              maxCostUsd: 0.001,
            }),
          () =>
            domain.listDomainPages(owner.id, project.cuid, req(), {
              maxCostUsd: 0.001,
            }),
        ]) {
          await expect(call()).rejects.toMatchObject({
            statusCode: 422,
            data: { code: "cost_above_max" },
          });
        }
        expect(sent).toHaveLength(0);
        expect(await db.select().from(researchSearches)).toHaveLength(0);
      });
    });

    it("accepts the estimate's own maxUsd", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const estimate = await domain.estimateDomainRequest(
          owner.id,
          project.cuid,
          { ...req(), kind: "keywords" },
        );
        const result = await domain.listDomainKeywords(
          owner.id,
          project.cuid,
          req(),
          { maxCostUsd: estimate.maxUsd },
        );
        expect(result.rows).toHaveLength(3);
      });
    });

    it("answers 402 spend_limit_reached for a project over its limit and calls nothing", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await db
          .insert(user)
          .values({
            id: "admin-1",
            name: "Admin",
            email: "admin@example.com",
            emailVerified: true,
            role: "admin",
          })
          .onConflictDoNothing();
        await setProjectSpendLimit("admin-1", project.cuid, 0.001);

        await expect(
          domain.listDomainKeywords(owner.id, project.cuid, req()),
        ).rejects.toMatchObject({
          statusCode: 402,
          data: { code: "spend_limit_reached" },
        });
        expect(sent).toHaveLength(0);
      });
    });

    it("refuses without credentials when something would be paid", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        process.env.DATAFORSEO_LOGIN = "";
        await expect(
          domain.getDomainOverview(owner.id, project.cuid, req()),
        ).rejects.toMatchObject({
          statusCode: 503,
          data: { code: "provider_not_configured" },
        });
        expect(sent).toHaveLength(0);
      });
    });

    it("never writes to a Search Console table", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const property = await makeGscProperty({ projectId: project.id });
        await makeDailyQuery({
          propertyId: property.id,
          date: "2026-12-01",
          query: "hotel",
          clicks: 3,
          impressions: 30,
          position: 4,
        });
        const before = await db.select().from(gscDailyQuery);

        await domain.getDomainOverview(owner.id, project.cuid, req());
        await domain.listDomainKeywords(owner.id, project.cuid, req());
        await domain.listDomainPages(owner.id, project.cuid, req());

        expect(await db.select().from(gscDailyQuery)).toEqual(before);
      });
    });

    it("answers 404 on every function for a foreign project", async () => {
      await withCleanDb(async () => {
        const { project } = await setup();
        const stranger = await makeUser();
        for (const call of [
          () => domain.getDomainOverview(stranger.id, project.cuid, req()),
          () => domain.listDomainKeywords(stranger.id, project.cuid, req()),
          () => domain.listDomainPages(stranger.id, project.cuid, req()),
          () =>
            domain.estimateDomainRequest(stranger.id, project.cuid, {
              ...req(),
              kind: "overview",
            }),
          () => history.listSearches(stranger.id, project.cuid, "domain"),
          () => history.removeSearch(stranger.id, project.cuid, "whatever"),
          () =>
            exporter.exportDomainTable(stranger.id, project.cuid, {
              ...req(),
              table: "keywords",
              pages: [1],
              format: "csv",
              locale: "en",
            }),
        ]) {
          await expect(call()).rejects.toMatchObject({ statusCode: 404 });
        }
        expect(sent).toHaveLength(0);
      });
    });
  });

  describe("history", () => {
    it("records one entry per search whichever call ran, with label, params and the cost of every run", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();

        const a = await domain.getDomainOverview(
          owner.id,
          project.cuid,
          req({ target: "example.org/blog/" }),
        );
        const b = await domain.listDomainKeywords(
          owner.id,
          project.cuid,
          req({ target: "example.org/blog/" }),
        );
        await domain.listDomainPages(
          owner.id,
          project.cuid,
          req({ target: "example.org/blog/" }),
        );

        expect(b.searchCuid).toBe(a.searchCuid);
        const list = await history.listSearches(
          owner.id,
          project.cuid,
          "domain",
        );
        expect(list).toHaveLength(1);
        expect(list[0]).toMatchObject({
          cuid: a.searchCuid,
          kind: "domain",
          label: "example.org/blog/ · Ordner · Germany",
          params: {
            target: { host: "example.org", path: "/blog/", scope: "folder" },
            locationCode: DE,
            languageCode: "de",
          },
        });
        expect(list[0]!.costUsd).toBeCloseTo(
          0.01212 + (0.012 + 0.00036) + (0.012 + 0.00024),
          8,
        );
      });
    });

    it("keeps the newest 20: the 21st search removes the oldest", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        for (let i = 1; i <= 21; i += 1) {
          await domain.getDomainOverview(
            owner.id,
            project.cuid,
            req({ target: `site${i}.example.org` }),
          );
        }

        const list = await history.listSearches(
          owner.id,
          project.cuid,
          "domain",
        );
        expect(list).toHaveLength(20);
        const hosts = list.map(
          (s) => (s.params as { target: { host: string } }).target.host,
        );
        expect(hosts[0]).toBe("site21.example.org");
        expect(hosts).not.toContain("site1.example.org");
        expect(await db.select().from(researchSearches)).toHaveLength(20);
      });
    });

    it("moves a repeated search to the top without a second row", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        for (const host of [
          "a.example.org",
          "b.example.org",
          "c.example.org",
        ]) {
          await domain.getDomainOverview(
            owner.id,
            project.cuid,
            req({ target: host }),
          );
        }
        const before = await history.listSearches(
          owner.id,
          project.cuid,
          "domain",
        );
        expect(before.map((s) => s.label.split(" ")[0])).toEqual([
          "c.example.org",
          "b.example.org",
          "a.example.org",
        ]);

        const repeat = await domain.getDomainOverview(
          owner.id,
          project.cuid,
          req({ target: "a.example.org" }),
        );

        const after = await history.listSearches(
          owner.id,
          project.cuid,
          "domain",
        );
        expect(after).toHaveLength(3);
        expect(after[0]!.cuid).toBe(repeat.searchCuid);
        expect(after[0]!.label.startsWith("a.example.org")).toBe(true);
        // The repeat came from the cache: it adds no cost to the entry.
        expect(after[0]!.costUsd).toBeCloseTo(0.01212, 8);
      });
    });

    it("keeps each kind and each project separate and removes one entry on request", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const other = await makeProject({ userId: owner.id });
        const run = await domain.getDomainOverview(
          owner.id,
          project.cuid,
          req(),
        );
        await domain.getDomainOverview(owner.id, other.cuid, req());

        expect(
          await history.listSearches(owner.id, project.cuid, "keyword_ideas"),
        ).toEqual([]);
        expect(
          await history.listSearches(owner.id, other.cuid, "domain"),
        ).toHaveLength(1);
        await expect(
          history.listSearches(owner.id, project.cuid, "nonsense"),
        ).rejects.toMatchObject({
          statusCode: 400,
          data: { code: "invalid_kind" },
        });

        // Another project's entry is a 404, like a missing one.
        await expect(
          history.removeSearch(owner.id, other.cuid, run.searchCuid!),
        ).rejects.toMatchObject({ statusCode: 404 });
        await history.removeSearch(owner.id, project.cuid, run.searchCuid!);
        expect(
          await history.listSearches(owner.id, project.cuid, "domain"),
        ).toEqual([]);
        expect(
          await history.listSearches(owner.id, other.cuid, "domain"),
        ).toHaveLength(1);
        await expect(
          history.removeSearch(owner.id, project.cuid, run.searchCuid!),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });

    it("adds the cost of a later paid run to the entry", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await domain.getDomainOverview(owner.id, project.cuid, req());
        // The cached answer runs out.
        await clearRedis();
        await db
          .update(providerResponseCache)
          .set({ expiresAt: new Date(Date.now() - 3_600_000) });

        await domain.getDomainOverview(owner.id, project.cuid, req());

        const [row] = await db.select().from(researchSearches);
        expect(sent).toHaveLength(2);
        expect(row!.costUsd).toBeCloseTo(0.01212 * 2, 8);
      });
    });
  });

  describe("export", () => {
    it("exports exactly the loaded pages from the cache and makes no provider call", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const input = req({
          sort: { key: "traffic", dir: "desc" },
          pageSize: 50,
        });
        await domain.listDomainKeywords(owner.id, project.cuid, {
          ...input,
          page: 1,
        });
        await domain.listDomainKeywords(owner.id, project.cuid, {
          ...input,
          page: 2,
        });
        const callsBefore = sent.length;
        const entriesBefore = (
          await db.select().from(providerCostEntries)
        ).filter((e) => !e.cached).length;

        const file = await exporter.exportDomainTable(owner.id, project.cuid, {
          ...input,
          table: "keywords",
          pages: [2, 1, 1],
          format: "csv",
          locale: "en",
        });

        expect(sent).toHaveLength(callsBefore);
        expect(
          (await db.select().from(providerCostEntries)).filter(
            (e) => !e.cached,
          ),
        ).toHaveLength(entriesBefore);
        expect(file).toMatchObject({ rows: 6, total: 4812, truncated: false });
        expect(file.fileName).toContain("domain-keywords");
        const lines = file.body
          .replace(/^\uFEFF/, "")
          .trim()
          .split("\r\n");
        expect(lines[0]).toBe(
          "Keyword,Rank,Volume,Traffic (estimated),CPC,Ranking URL,Difficulty,Market",
        );
        expect(lines).toHaveLength(7);
        expect(lines[1]).toBe(
          "hotel jena 0,1,1000,500,0.5,https://example.org/p0,30,Germany (de)",
        );
      });
    });

    it("exports the pages table and answers 409 result_expired for a page that is not cached, without a call", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await domain.listDomainPages(owner.id, project.cuid, req());
        const callsBefore = sent.length;

        const file = await exporter.exportDomainTable(owner.id, project.cuid, {
          ...req(),
          table: "pages",
          pages: [1],
          format: "tsv",
          locale: "de",
        });
        expect(file.body.split("\n")[0]).toBe(
          "URL\tTraffic (geschätzt)\tAnzahl Keywords\tMarkt",
        );
        expect(file.rows).toBe(2);

        await expect(
          exporter.exportDomainTable(owner.id, project.cuid, {
            ...req(),
            table: "pages",
            pages: [1, 2],
            format: "csv",
            locale: "en",
          }),
        ).rejects.toMatchObject({
          statusCode: 409,
          data: { code: "result_expired", page: 2 },
        });
        expect(sent).toHaveLength(callsBefore);
      });
    });
  });
});
