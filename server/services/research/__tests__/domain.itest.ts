import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { db } from "#server/db";
import {
  dataforseoLocations,
  gscDailyQuery,
  providerCostEntries,
  projectKeywordMetrics,
  providerResponseCache,
  researchSearches,
  savedKeywords,
  user,
} from "#server/db/schema.postgres";
import { getRedis } from "#server/infra/redis";
import {
  DataForSeoTransportError,
  setDataForSeoTransport,
  type DataForSeoTransport,
} from "#server/infra/provider/dataforseo-http";
import { ageAnswers, storedFetchTimes } from "#server/test/age-answers";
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
const { DOMAIN_CALL_TIMEOUT_MS } =
  await import("#server/services/provider/calls/domain-research");
const { LOCK_TTL_SECONDS } = await import("#server/services/provider/cache");
const domain = await import("../domain");
const saved = await import("../saved-keywords");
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

const LIKE_OPERATORS = ["like", "not_like", "ilike", "not_ilike"];
const COMMON_OPERATORS = [
  "regex",
  "not_regex",
  "<",
  "<=",
  ">",
  ">=",
  "=",
  "<>",
  "in",
  "not_in",
];

/**
 * What the provider's documentation refuses, refused by the fake too (read
 * through a summary: UNVERIFIED, see domain-research-prices.ts). A request the
 * real provider would turn away must fail here instead of passing silently:
 * more than 1,000 rows, more than 8 filter conditions, more than 3 sort rules,
 * a condition value above 1,000 characters, an operator the endpoint does not
 * know (relevant_pages has no `like`), a filter on the overview.
 */
function refuseWhatTheDocsRefuse(path: string, body: Record<string, unknown>) {
  const refuse = (why: string) => {
    throw new Error(`the provider refuses this request: ${why}`);
  };
  const overview = path.endsWith("/domain_rank_overview/live");
  if (overview && body.filters !== undefined) refuse("overview has no filters");
  if (typeof body.limit === "number" && body.limit > 1000)
    refuse(`limit ${body.limit} above 1000`);
  if (Array.isArray(body.order_by) && body.order_by.length > 3)
    refuse("more than 3 order_by rules");
  if (body.filters === undefined) return;
  const filters = body.filters as unknown[];
  const conditions =
    typeof filters[0] === "string"
      ? [filters]
      : filters.filter((_, i) => i % 2 === 0);
  if (conditions.length > 8) refuse(`${conditions.length} filter conditions`);
  filters
    .filter((_, i) => typeof filters[0] !== "string" && i % 2 === 1)
    .forEach((joiner) => {
      if (joiner !== "and" && joiner !== "or") refuse(`joiner ${joiner}`);
    });
  const allowed = path.endsWith("/ranked_keywords/live")
    ? [...COMMON_OPERATORS, ...LIKE_OPERATORS]
    : COMMON_OPERATORS;
  for (const condition of conditions as unknown[][]) {
    if (condition.length !== 3) refuse("a condition has three parts");
    if (!allowed.includes(condition[1] as string))
      refuse(`operator ${String(condition[1])} on ${path}`);
    if (typeof condition[2] === "string" && condition[2].length > 1000)
      refuse("a condition value above 1000 characters");
  }
}

const transport: DataForSeoTransport = async (request) => {
  const path = new URL(request.url).pathname;
  const body = (
    JSON.parse(request.body ?? "[]") as Record<string, unknown>[]
  )[0]!;
  sent.push({ path, body });
  refuseWhatTheDocsRefuse(path, body);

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

  describe("saving keywords", () => {
    const from = (pages: number[]) => ({
      kind: "domain" as const,
      ...req(),
      pageSize: 100,
      pages,
    });

    it("saves rows of the loaded pages with the cached metrics, marks them and never pays", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const table = req({ pageSize: 100 });
        const before = await domain.listDomainKeywords(
          owner.id,
          project.cuid,
          table,
        );
        const first = before.rows[0]!;
        expect(first.saved).toBe(false);
        const calls = sent.length;

        const result = await saved.saveKeywords(owner.id, project.cuid, {
          from: from([1]),
          keywords: [first.keyword, "not in the table"],
        });

        expect(result).toEqual({ created: 2, updated: 0, withoutMetrics: 1 });
        expect(sent).toHaveLength(calls);
        expect(
          (await db.select().from(savedKeywords)).map((row) => row.source),
        ).toEqual(["domain", "domain"]);
        expect(await db.select().from(projectKeywordMetrics)).toMatchObject([
          {
            locationCode: DE,
            volume: first.volume,
            cpc: first.cpc,
            difficulty: first.difficulty,
            competition: null,
            intent: null,
          },
        ]);
        const after = await domain.listDomainKeywords(
          owner.id,
          project.cuid,
          table,
        );
        expect(after.rows[0]!.saved).toBe(true);
      });
    });

    it("keeps the intent and competition a fuller source stored", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const loaded = await domain.listDomainKeywords(
          owner.id,
          project.cuid,
          req({ pageSize: 100 }),
        );
        const first = loaded.rows[0]!;
        await db.insert(projectKeywordMetrics).values({
          projectId: project.id,
          normalizedKeyword: first.keyword,
          locationCode: DE,
          languageCode: "de",
          volume: 1,
          competition: 0.5,
          intent: "commercial",
          intentSource: "provider",
          fetchedAt: new Date("2020-01-01"),
        });

        await saved.saveKeywords(owner.id, project.cuid, {
          from: from([1]),
          keywords: [first.keyword],
        });

        expect(await db.select().from(projectKeywordMetrics)).toMatchObject([
          {
            volume: first.volume,
            competition: 0.5,
            intent: "commercial",
          },
        ]);
      });
    });

    it("saves without metrics when the page was never loaded, and for a city market", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        expect(
          await saved.saveKeywords(owner.id, project.cuid, {
            from: from([3]),
            keywords: ["never loaded"],
          }),
        ).toEqual({ created: 1, updated: 0, withoutMetrics: 1 });
        expect(sent).toHaveLength(0);

        // National numbers are not the local volume of a city.
        const city = req({ locationCode: JENA, pageSize: 100 });
        const loaded = await domain.listDomainKeywords(
          owner.id,
          project.cuid,
          city,
        );
        expect(
          await saved.saveKeywords(owner.id, project.cuid, {
            from: { ...from([1]), locationCode: JENA },
            keywords: [loaded.rows[0]!.keyword],
          }),
        ).toEqual({ created: 1, updated: 0, withoutMetrics: 1 });
        expect(await db.select().from(projectKeywordMetrics)).toEqual([]);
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
          ["page_address", "regex", "(?i)guide"],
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
          label: "example.org/blog · Germany",
          resultRows: 99,
          params: {
            target: { host: "example.org", path: "/blog", scope: "folder" },
            locationCode: DE,
            languageCode: "de",
            view: { tab: "pages", pageSize: 50 },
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
        const entriesBefore = (await db.select().from(providerCostEntries))
          .length;

        const file = await exporter.exportDomainTable(owner.id, project.cuid, {
          ...input,
          table: "keywords",
          pages: [2, 1, 1],
          format: "csv",
          locale: "en",
        });

        expect(sent).toHaveLength(callsBefore);
        // An export is a read: no ledger entry, not even a free cached one.
        expect(await db.select().from(providerCostEntries)).toHaveLength(
          entriesBefore,
        );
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
  describe("review fixes", () => {
    it("times a request out before the gateway's lock on it expires", () => {
      // After a timeout the marker is written onto the lock; an expired lock
      // would leave a marker that never expires.
      expect(DOMAIN_CALL_TIMEOUT_MS).toBeLessThan(LOCK_TTL_SECONDS * 1000);
    });

    const refused = async (promise: Promise<unknown>) => {
      try {
        await promise;
      } catch (error) {
        return error as { statusCode: number; data?: Record<string, unknown> };
      }
      throw new Error("expected the call to be refused");
    };

    describe("text a database refuses", () => {
      it.each([
        ["a NUL byte in the target", { target: "exam\u0000ple.org" }],
        ["a lone surrogate in the target", { target: "example.org/\uD800" }],
        ["a line break inside the target", { target: "example.org/a\nb" }],
      ])(
        "answers 400 invalid_target for %s, before any call",
        async (_, over) => {
          await withCleanDb(async () => {
            const { owner, project } = await setup();
            for (const call of [
              () => domain.getDomainOverview(owner.id, project.cuid, req(over)),
              () =>
                domain.listDomainKeywords(owner.id, project.cuid, req(over)),
              () => domain.listDomainPages(owner.id, project.cuid, req(over)),
              () =>
                domain.estimateDomainRequest(
                  owner.id,
                  project.cuid,
                  req({ ...over, kind: "keywords" }),
                ),
            ]) {
              expect(await refused(call())).toMatchObject({
                statusCode: 400,
                data: { code: "invalid_target" },
              });
            }
            expect(sent).toHaveLength(0);
            expect(await db.select().from(researchSearches)).toHaveLength(0);
          });
        },
      );

      it.each([
        ["search", { search: "a\u0000b" }],
        ["search", { search: "lone \uDC00" }],
        ["include term", { filters: { include: ["ok", "a\u0000"] } }],
        ["exclude term", { filters: { exclude: ["\uD83D"] } }],
      ])(
        "answers 400 invalid_filter for a %s with such text, before any call",
        async (_, over) => {
          await withCleanDb(async () => {
            const { owner, project } = await setup();
            expect(
              await refused(
                domain.listDomainKeywords(owner.id, project.cuid, req(over)),
              ),
            ).toMatchObject({
              statusCode: 400,
              data: { code: "invalid_filter" },
            });
            if ("search" in over) {
              expect(
                await refused(
                  domain.listDomainPages(owner.id, project.cuid, req(over)),
                ),
              ).toMatchObject({
                statusCode: 400,
                data: { code: "invalid_filter" },
              });
            }
            expect(sent).toHaveLength(0);
            expect(await db.select().from(providerCostEntries)).toHaveLength(0);
          });
        },
      );

      it("still takes text that only looks unusual", async () => {
        await withCleanDb(async () => {
          const { owner, project } = await setup();
          await domain.listDomainKeywords(
            owner.id,
            project.cuid,
            req({ search: "über 日本 😀 100%", target: "bücher.example.org" }),
          );
          expect(sent).toHaveLength(1);
        });
      });
    });

    describe("market coverage", () => {
      it("answers 422 market_not_covered for a language the provider does not cover, before any call", async () => {
        await withCleanDb(async () => {
          const { owner, project } = await setup();
          const fr = req({ languageCode: "fr" });
          for (const call of [
            () => domain.getDomainOverview(owner.id, project.cuid, fr),
            () => domain.listDomainKeywords(owner.id, project.cuid, fr),
            () => domain.listDomainPages(owner.id, project.cuid, fr),
            () =>
              domain.estimateDomainRequest(owner.id, project.cuid, {
                ...fr,
                kind: "overview",
              }),
          ]) {
            expect(await refused(call())).toMatchObject({
              statusCode: 422,
              data: { code: "market_not_covered" },
            });
          }
          expect(sent).toHaveLength(0);
          expect(await db.select().from(providerCostEntries)).toHaveLength(0);
          expect(await db.select().from(researchSearches)).toHaveLength(0);
        });
      });

      it("takes a covered language in a city", async () => {
        await withCleanDb(async () => {
          const { owner, project } = await setup();
          await domain.getDomainOverview(
            owner.id,
            project.cuid,
            req({ locationCode: JENA }),
          );
          expect(sent).toHaveLength(1);
        });
      });

      it("exports a cached page of a market the provider no longer covers", async () => {
        await withCleanDb(async () => {
          const { owner, project } = await setup();
          await domain.listDomainPages(owner.id, project.cuid, req());
          await db
            .update(dataforseoLocations)
            .set({ labsLanguageCodes: ["en"] })
            .where(eq(dataforseoLocations.locationCode, DE));

          const file = await exporter.exportDomainTable(
            owner.id,
            project.cuid,
            {
              ...req(),
              table: "pages",
              pages: [1],
              format: "csv",
              locale: "en",
            },
          );
          expect(file.rows).toBe(2);
        });
      });

      it("sends the language code with its case (zh-TW) to the provider, however it is typed", async () => {
        await withCleanDb(async () => {
          const { owner, project } = await setup();
          await db.insert(dataforseoLocations).values({
            locationCode: 2158,
            locationName: "Taiwan",
            countryIsoCode: "TW",
            locationType: "Country",
            defaultLanguageCode: "zh-TW",
            labsLanguageCodes: ["zh-TW"],
          });
          for (const typed of ["zh-TW", "zh-tw", "ZH-TW"]) {
            await domain.listDomainKeywords(
              owner.id,
              project.cuid,
              req({ locationCode: 2158, languageCode: typed, search: typed }),
            );
            await domain.listDomainPages(
              owner.id,
              project.cuid,
              req({ locationCode: 2158, languageCode: typed, search: typed }),
            );
          }
          await domain.getDomainOverview(
            owner.id,
            project.cuid,
            req({ locationCode: 2158, languageCode: "zh-tw" }),
          );
          expect(sent.length).toBeGreaterThanOrEqual(3);
          expect(new Set(sent.map((s) => s.body.language_code))).toEqual(
            new Set(["zh-TW"]),
          );
          const [entry] = await history.listSearches(
            owner.id,
            project.cuid,
            "domain",
          );
          expect(entry!.params).toMatchObject({
            locationCode: 2158,
            languageCode: "zh-TW",
          });
        });
      });

      it("lets a market through whose coverage was never synced", async () => {
        await withCleanDb(async () => {
          const { owner, project } = await setup();
          await db.insert(dataforseoLocations).values({
            locationCode: 2250,
            locationName: "France",
            countryIsoCode: "FR",
            locationType: "Country",
            defaultLanguageCode: "fr",
          });
          const result = await domain.getDomainOverview(
            owner.id,
            project.cuid,
            req({ locationCode: 2250, languageCode: "fr" }),
          );
          expect(result.market.coverage).toBe("unknown");
          expect(sent).toHaveLength(1);
        });
      });

      it("treats a country as covered for Hong Kong and Taiwan, which the provider lists as regions", async () => {
        await withCleanDb(async () => {
          const { owner, project } = await setup();
          await db.insert(dataforseoLocations).values({
            locationCode: 2344,
            locationName: "Hong Kong",
            countryIsoCode: "HK",
            locationType: "Country",
            defaultLanguageCode: "zh-TW",
            labsLanguageCodes: ["en", "zh-TW"],
          });
          const ok = await domain.getDomainOverview(
            owner.id,
            project.cuid,
            req({ locationCode: 2344, languageCode: "en" }),
          );
          expect(ok.market.coverage).toBe("full");
          expect(
            await refused(
              domain.getDomainOverview(
                owner.id,
                project.cuid,
                req({ locationCode: 2344, languageCode: "de" }),
              ),
            ),
          ).toMatchObject({
            statusCode: 422,
            data: { code: "market_not_covered" },
          });
        });
      });
    });

    describe("domains written differently", () => {
      it("sees bücher.de and xn--bcher-kva.de as one domain, for competitors and for the own domain", async () => {
        await withCleanDb(async () => {
          const { owner, project } = await setup("https://www.Bücher.de/");
          await makeTrackedCompetitor({
            projectId: project.id,
            domain: "Händler.de",
          });

          const own = await domain.getDomainOverview(
            owner.id,
            project.cuid,
            req({ target: "https://shop.xn--bcher-kva.de/x" }),
          );
          const competitor = await domain.getDomainOverview(
            owner.id,
            project.cuid,
            req({ target: "xn--hndler-bua.de" }),
          );
          const other = await domain.getDomainOverview(
            owner.id,
            project.cuid,
            req({ target: "xn--hndler-bua.com" }),
          );

          expect(own).toMatchObject({ isOwnDomain: true, isCompetitor: false });
          expect(competitor).toMatchObject({
            isOwnDomain: false,
            isCompetitor: true,
          });
          expect(other).toMatchObject({
            isOwnDomain: false,
            isCompetitor: false,
          });
        });
      });
    });

    describe("history keeps what was paid for", () => {
      it("stores the last tab, sort, filters and page size outside the identity, and the real row count", async () => {
        await withCleanDb(async () => {
          const { owner, project } = await setup();
          await domain.getDomainOverview(owner.id, project.cuid, req());
          const first = await history.listSearches(
            owner.id,
            project.cuid,
            "domain",
          );
          expect(first[0]).toMatchObject({
            resultRows: 321,
            params: { view: { tab: "overview" } },
          });

          const result = await domain.listDomainKeywords(
            owner.id,
            project.cuid,
            req({
              sort: { key: "volume", dir: "asc" },
              filters: { include: ["hotel"], rank: { max: 10 } },
              search: "jena",
              pageSize: 100,
            }),
          );

          const list = await history.listSearches(
            owner.id,
            project.cuid,
            "domain",
          );
          expect(list).toHaveLength(1);
          expect(list[0]!.cuid).toBe(result.searchCuid);
          expect(list[0]).toMatchObject({
            resultRows: 4812,
            params: {
              target: { host: "example.org", path: "", scope: "subdomains" },
              locationCode: DE,
              languageCode: "de",
              view: {
                tab: "keywords",
                sort: { key: "volume", dir: "asc" },
                filters: { include: ["hotel"], rank: { max: 10 } },
                search: "jena",
                pageSize: 100,
              },
            },
          });
        });
      });

      it("reopens the stored view from the cache at no cost", async () => {
        await withCleanDb(async () => {
          const { owner, project } = await setup();
          await domain.listDomainKeywords(
            owner.id,
            project.cuid,
            req({
              sort: { key: "rank", dir: "asc" },
              filters: { volume: { min: 10 } },
              pageSize: 200,
            }),
          );
          const [entry] = await history.listSearches(
            owner.id,
            project.cuid,
            "domain",
          );
          const stored = entry!.params as {
            target: { host: string; path: string; scope: "subdomains" };
            view: { sort: { key: string; dir: "asc" | "desc" } };
          };
          const callsBefore = sent.length;

          const again = await domain.listDomainKeywords(
            owner.id,
            project.cuid,
            {
              target: stored.target.host,
              scope: stored.target.scope,
              locationCode: DE,
              languageCode: "de",
              ...(entry!.params as { view: object }).view,
            },
          );

          expect(again.cached).toBe(true);
          expect(again.costUsd).toBe(0);
          expect(sent).toHaveLength(callsBefore);
        });
      });

      it.each([
        ["folder", "example.org/blog", "example.org/blog/"],
        ["url", "example.org/blog/post", "example.org/blog/post/"],
      ] as const)(
        "makes /blog and /blog/ one entry for scope %s",
        async (scope, a, b) => {
          await withCleanDb(async () => {
            const { owner, project } = await setup();
            const first = await domain.listDomainKeywords(
              owner.id,
              project.cuid,
              req({ target: a, scope }),
            );
            const second = await domain.listDomainKeywords(
              owner.id,
              project.cuid,
              req({ target: b, scope }),
            );
            expect(second.searchCuid).toBe(first.searchCuid);
            expect(await db.select().from(researchSearches)).toHaveLength(1);
            // One request too: both spellings are the same cache row.
            expect(sent).toHaveLength(1);
          });
        },
      );

      it("adds the cost of a billed failure to the history, once, and raises the error", async () => {
        await withCleanDb(async () => {
          const { owner, project } = await setup();
          const first = await domain.listDomainKeywords(
            owner.id,
            project.cuid,
            req(),
          );
          const failing = (path: string) =>
            path.endsWith("/relevant_pages/live");
          setDataForSeoTransport(async (request) =>
            failing(new URL(request.url).pathname)
              ? {
                  status: 200,
                  json: {
                    status_code: 20000,
                    cost: 0.012,
                    tasks: [
                      { status_code: 40501, status_message: "no", cost: 0.012 },
                    ],
                  },
                }
              : transport(request),
          );

          await expect(
            domain.listDomainPages(owner.id, project.cuid, req()),
          ).rejects.toMatchObject({ statusCode: 502 });

          const [entry] = await db.select().from(researchSearches);
          expect(entry!.cuid).toBe(first.searchCuid);
          expect(entry!.costUsd).toBeCloseTo(first.costUsd + 0.012, 8);
          // The failed run found no rows: what the entry showed stays.
          expect(entry!.resultRows).toBe(4812);
          expect(entry!.params).toMatchObject({ view: { tab: "pages" } });
        });
      });

      it.each([
        ["a gateway timeout", { status: 504, json: null }],
        ["a 200 that is not JSON", { status: 200, json: null }],
      ])("counts %s like a timeout: possibly billed", async (_name, answer) => {
        await withCleanDb(async () => {
          const { owner, project } = await setup();
          const first = await domain.listDomainKeywords(
            owner.id,
            project.cuid,
            req(),
          );
          const { expectedUsd } = await domain.estimateDomainRequest(
            owner.id,
            project.cuid,
            { ...req(), kind: "pages" },
          );
          setDataForSeoTransport(async () => answer);

          await expect(
            domain.listDomainPages(owner.id, project.cuid, req()),
          ).rejects.toMatchObject({ possiblyBilled: true });

          const [entry] = await db.select().from(researchSearches);
          expect(entry!.costUsd).toBeCloseTo(first.costUsd + expectedUsd, 8);
        });
      });

      it("leaves no trace of a failure that was not billed", async () => {
        await withCleanDb(async () => {
          const { owner, project } = await setup();
          setDataForSeoTransport(async () => ({
            status: 200,
            json: {
              status_code: 20000,
              tasks: [{ status_code: 50000, status_message: "boom", cost: 0 }],
            },
          }));
          await expect(
            domain.getDomainOverview(owner.id, project.cuid, req()),
          ).rejects.toMatchObject({ statusCode: 502 });
          expect(await db.select().from(researchSearches)).toHaveLength(0);
        });
      });

      it("has a label without a word of a language", async () => {
        await withCleanDb(async () => {
          const { owner, project } = await setup();
          await domain.getDomainOverview(
            owner.id,
            project.cuid,
            req({ target: "example.org/blog", scope: "domain" }),
          );
          const [entry] = await history.listSearches(
            owner.id,
            project.cuid,
            "domain",
          );
          expect(entry!.label).toBe("example.org · Germany");
        });
      });
    });

    describe("export reads with peek", () => {
      it("works without provider credentials, with no ledger entry and no spend check", async () => {
        await withCleanDb(async () => {
          const { owner, project } = await setup();
          await domain.listDomainKeywords(owner.id, project.cuid, req());
          await domain.listDomainPages(owner.id, project.cuid, req());
          Reflect.deleteProperty(process.env, "DATAFORSEO_LOGIN");
          Reflect.deleteProperty(process.env, "DATAFORSEO_PASSWORD");
          await setProjectSpendLimit(owner.id, project.cuid, 0.0001);
          const entries = (await db.select().from(providerCostEntries)).length;
          const calls = sent.length;

          for (const table of ["keywords", "pages"] as const) {
            const file = await exporter.exportDomainTable(
              owner.id,
              project.cuid,
              {
                ...req(),
                table,
                pages: [1],
                format: "csv",
                locale: "en",
              },
            );
            expect(file.rows).toBeGreaterThan(0);
          }

          expect(sent).toHaveLength(calls);
          expect(await db.select().from(providerCostEntries)).toHaveLength(
            entries,
          );
        });
      });

      it("still marks tracked keywords in the file's rows source", async () => {
        await withCleanDb(async () => {
          const { owner, project } = await setup();
          await domain.listDomainKeywords(owner.id, project.cuid, req());
          const loaded = await domain.loadCachedDomainPages(
            owner.id,
            project.cuid,
            "keywords",
            req(),
            [1],
          );
          expect(loaded.rows).toHaveLength(3);
          expect(loaded.rows[0]).toMatchObject({
            keyword: "hotel jena 0",
            tracked: false,
            saved: false,
          });
        });
      });
    });

    describe("a location code that is no integer of the database", () => {
      it("answers 400 unknown_location and sends nothing", async () => {
        await withCleanDb(async () => {
          const { owner, project } = await setup();
          for (const locationCode of [2_147_483_648, 99_999_999_999]) {
            for (const call of [
              () =>
                domain.getDomainOverview(
                  owner.id,
                  project.cuid,
                  req({ locationCode }),
                ),
              () =>
                domain.listDomainKeywords(
                  owner.id,
                  project.cuid,
                  req({ locationCode }),
                ),
              () =>
                domain.estimateDomainRequest(owner.id, project.cuid, {
                  ...req({ locationCode }),
                  kind: "pages",
                }),
            ]) {
              expect(await refused(call())).toMatchObject({
                statusCode: 400,
                data: { code: "unknown_location" },
              });
            }
          }
          expect(sent).toHaveLength(0);
        });
      });
    });

    describe("a retry that is held back", () => {
      it("is named in the estimate after a failure that may have been billed, and only then", async () => {
        await withCleanDb(async () => {
          const { owner, project } = await setup();
          const keywords = (kind: "keywords" | "pages" | "overview") => ({
            ...req(),
            kind,
          });
          const before = await domain.estimateDomainRequest(
            owner.id,
            project.cuid,
            keywords("keywords"),
          );
          expect(before.assumptions.map((a) => a.key)).not.toContain(
            "retryBlocked",
          );

          setDataForSeoTransport(async (request) => {
            const body = JSON.parse(request.body ?? "[]")[0] as Record<
              string,
              unknown
            >;
            sent.push({ path: new URL(request.url).pathname, body });
            throw new DataForSeoTransportError("timeout", "slow", null);
          });
          await expect(
            domain.listDomainKeywords(owner.id, project.cuid, req()),
          ).rejects.toMatchObject({
            code: expect.stringMatching(/^provider_/),
          });

          const held = await domain.estimateDomainRequest(
            owner.id,
            project.cuid,
            keywords("keywords"),
          );
          expect(held.assumptions.map((a) => a.key)).toContain("retryBlocked");
          // Another request is not held.
          const other = await domain.estimateDomainRequest(
            owner.id,
            project.cuid,
            keywords("overview"),
          );
          expect(other.assumptions.map((a) => a.key)).not.toContain(
            "retryBlocked",
          );
        });
      });
    });

    describe("limits before the call", () => {
      it("answers 400 condition_too_long for an address the provider would not take, with no call", async () => {
        await withCleanDb(async () => {
          const { owner, project } = await setup();
          const long = req({
            target: `example.org/${"a".repeat(1100)}`,
            scope: "url",
          });
          for (const call of [
            () => domain.listDomainKeywords(owner.id, project.cuid, long),
            () => domain.listDomainPages(owner.id, project.cuid, long),
            () =>
              domain.estimateDomainRequest(owner.id, project.cuid, {
                ...long,
                kind: "keywords",
              }),
          ]) {
            expect(await refused(call())).toMatchObject({
              statusCode: 400,
              data: { code: "condition_too_long", limit: 1000 },
            });
          }
          expect(sent).toHaveLength(0);
          // The overview has no condition: a long address is only its host.
          await domain.getDomainOverview(owner.id, project.cuid, long);
        });
      });

      it("counts distinct terms against the limit of 8, not the typed ones", async () => {
        await withCleanDb(async () => {
          const { owner, project } = await setup();
          await domain.listDomainKeywords(
            owner.id,
            project.cuid,
            req({
              target: "example.org/blog",
              filters: {
                include: ["a", "A", " a", "b", "B", "c", "C", "d", "D", "e"],
                exclude: ["f", "F"],
                volume: { min: 1 },
              },
            }),
          );
          expect(sent).toHaveLength(1);
          // folder 1 + a b c d e 5 + f 1 + volume 1 = 8
          expect((sent[0]!.body.filters as unknown[]).length).toBe(15);
        });
      });

      it("refuses the filters of the other table, in the estimate as in the call", async () => {
        await withCleanDb(async () => {
          const { owner, project } = await setup();
          for (const filters of [
            { include: ["a"] },
            { volume: { min: 1 } },
            { rank: { max: 3 } },
          ]) {
            expect(
              await refused(
                domain.estimateDomainRequest(owner.id, project.cuid, {
                  ...req({ filters }),
                  kind: "pages",
                }),
              ),
            ).toMatchObject({
              statusCode: 400,
              data: { code: "invalid_filter" },
            });
            expect(
              await refused(
                domain.listDomainPages(
                  owner.id,
                  project.cuid,
                  req({ filters }),
                ),
              ),
            ).toMatchObject({
              statusCode: 400,
              data: { code: "invalid_filter" },
            });
          }
          expect(
            await refused(
              domain.estimateDomainRequest(owner.id, project.cuid, {
                ...req({ filters: { keywordCount: { min: 1 } } }),
                kind: "keywords",
              }),
            ),
          ).toMatchObject({
            statusCode: 400,
            data: { code: "invalid_filter" },
          });
          expect(sent).toHaveLength(0);
        });
      });
    });

    describe("the request that is sent", () => {
      it("finds an address search however it is typed, in the pages request", async () => {
        await withCleanDb(async () => {
          const { owner, project } = await setup();
          await domain.listDomainPages(
            owner.id,
            project.cuid,
            req({ search: "Über%20Uns" }),
          );
          expect(sent[0]!.body.filters).toEqual([
            "page_address",
            "regex",
            "(?i)(?:%C3%9Cber%20Uns|Über Uns|Über%20Uns)",
          ]);
        });
      });
    });
  });

  describe("old results stay viewable", () => {
    const table = {
      sort: { key: "traffic", dir: "desc" as const },
      pageSize: 50,
    };
    const runAll = async () => {
      const { owner, project } = await setup();
      const overview = await domain.getDomainOverview(
        owner.id,
        project.cuid,
        req(),
      );
      const keywords = await domain.listDomainKeywords(
        owner.id,
        project.cuid,
        req(table),
      );
      const pages = await domain.listDomainPages(owner.id, project.cuid, req());
      await ageAnswers();
      return { owner, project, overview, keywords, pages };
    };
    const reopen = (
      ownerId: string,
      projectCuid: string,
      over: Record<string, unknown>,
    ) =>
      domain.reopenDomainResearch(ownerId, projectCuid, {
        ...req(),
        kind: "overview",
        ...over,
      });

    it("reopens the overview and both tables after the cache time, stale, without a call", async () => {
      await withCleanDb(async () => {
        const { owner, project, overview, keywords, pages } = await runAll();
        const [oldest] = await storedFetchTimes();
        expect([overview.stale, keywords.stale, pages.stale]).toEqual([
          false,
          false,
          false,
        ]);
        const calls = sent.length;
        const ledger = (await db.select().from(providerCostEntries)).length;

        const again = {
          overview: await reopen(owner.id, project.cuid, {}),
          keywords: await reopen(owner.id, project.cuid, {
            kind: "keywords",
            ...table,
          }),
          pages: await reopen(owner.id, project.cuid, { kind: "pages" }),
        };

        expect(again.overview).toMatchObject({
          stale: true,
          cached: true,
          costUsd: 0,
          fetchedAt: oldest,
          estimatedTraffic: overview.estimatedTraffic,
          searchCuid: overview.searchCuid,
        });
        expect(again.keywords).toMatchObject({
          stale: true,
          costUsd: 0,
          rows: keywords.rows,
          total: keywords.total,
        });
        expect(again.pages).toMatchObject({
          stale: true,
          costUsd: 0,
          rows: pages.rows,
          total: pages.total,
        });
        expect(sent).toHaveLength(calls);
        expect(await db.select().from(providerCostEntries)).toHaveLength(
          ledger,
        );
        const [entry] = await history.listSearches(
          owner.id,
          project.cuid,
          "domain",
        );
        expect(entry!.viewable).toBe(true);
      });
    });

    it("never prices an expired answer at zero and pays each call again", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await runAll();
        const calls = sent.length;

        for (const kind of ["overview", "keywords", "pages"] as const) {
          const estimate = await domain.estimateDomainRequest(
            owner.id,
            project.cuid,
            {
              ...req(kind === "keywords" ? table : {}),
              kind,
            },
          );
          expect(estimate.cached, kind).toBe(false);
          expect(estimate.expectedUsd, kind).toBeGreaterThan(0);
        }
        const fresh = await domain.getDomainOverview(
          owner.id,
          project.cuid,
          req(),
        );

        expect(fresh).toMatchObject({ cached: false, stale: false });
        expect(sent).toHaveLength(calls + 1);
        expect(await reopen(owner.id, project.cuid, {})).toMatchObject({
          stale: false,
        });
        // The other tables keep their own, older date.
        expect(
          await reopen(owner.id, project.cuid, { kind: "pages" }),
        ).toMatchObject({ stale: true });
      });
    });

    it("keeps the old result readable when the refresh fails", async () => {
      await withCleanDb(async () => {
        const { owner, project, overview } = await runAll();
        setDataForSeoTransport(async () => {
          throw new DataForSeoTransportError(
            "connection",
            "offline",
            null,
            "/",
          );
        });

        await expect(
          domain.getDomainOverview(owner.id, project.cuid, req()),
        ).rejects.toThrow();

        expect(await reopen(owner.id, project.cuid, {})).toMatchObject({
          stale: true,
          estimatedTraffic: overview.estimatedTraffic,
        });
      });
    });

    it("keeps the date of every page apart", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await domain.listDomainKeywords(
          owner.id,
          project.cuid,
          req({ ...table, page: 1 }),
        );
        await ageAnswers();
        await domain.listDomainKeywords(
          owner.id,
          project.cuid,
          req({ ...table, page: 2 }),
        );

        const first = await reopen(owner.id, project.cuid, {
          kind: "keywords",
          ...table,
          page: 1,
        });
        const second = await reopen(owner.id, project.cuid, {
          kind: "keywords",
          ...table,
          page: 2,
        });

        expect([first.stale, second.stale]).toEqual([true, false]);
        expect(first.fetchedAt < second.fetchedAt).toBe(true);
      });
    });

    it("says result_expired for an answer that is not stored, and hides it from another project", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await runAll();
        const other = await makeProject({ userId: owner.id });
        const calls = sent.length;

        await expect(
          reopen(owner.id, project.cuid, { target: "other.example" }),
        ).rejects.toMatchObject({
          statusCode: 409,
          data: { code: "result_expired" },
        });
        await expect(reopen(owner.id, other.cuid, {})).rejects.toMatchObject({
          statusCode: 409,
          data: { code: "result_expired" },
        });
        const stranger = await makeUser();
        await expect(
          reopen(stranger.id, project.cuid, {}),
        ).rejects.toMatchObject({ statusCode: 404 });
        expect(sent).toHaveLength(calls);
      });
    });

    it("exports old pages with the date of the data, and saves without overwriting newer metrics", async () => {
      await withCleanDb(async () => {
        const { owner, project, keywords } = await runAll();
        const [oldest] = await storedFetchTimes();
        const calls = sent.length;

        const file = await exporter.exportDomainTable(owner.id, project.cuid, {
          ...req(table),
          table: "keywords",
          pages: [1],
          format: "csv",
          locale: "en",
        });
        expect(file.rows).toBe(keywords.rows.length);
        expect(file.fileName).toContain(`-${oldest!.slice(0, 10)}.csv`);

        const keyword = keywords.rows[0]!.keyword;
        const save = () =>
          saved.saveKeywords(owner.id, project.cuid, {
            from: { kind: "domain", ...req(table), pages: [1] },
            keywords: [keyword],
          });
        expect(await save()).toEqual({
          created: 1,
          updated: 0,
          withoutMetrics: 0,
        });
        const [old] = await db.select().from(projectKeywordMetrics);
        expect(old!.fetchedAt.getTime()).toBeLessThan(
          Date.now() - 2 * 86_400_000,
        );

        const newer = new Date();
        await db
          .update(projectKeywordMetrics)
          .set({ volume: 7, fetchedAt: newer });
        await save();
        const [kept] = await db.select().from(projectKeywordMetrics);
        expect(kept).toMatchObject({ volume: 7, fetchedAt: newer });
        expect(sent).toHaveLength(calls);
      });
    });
  });
});
