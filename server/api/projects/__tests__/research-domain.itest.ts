import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  dataforseoLocations,
  providerCostEntries,
} from "#server/db/schema.postgres";
import { getRedis } from "#server/infra/redis";
import {
  setDataForSeoTransport,
  type DataForSeoTransport,
} from "#server/infra/provider/dataforseo-http";
import {
  callEndpoint,
  callEndpointWithResponse,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import { makeProject, makeUser } from "#server/test/factories";
import { ageAnswers } from "#server/test/age-answers";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

const DE = 2276;

type Handler =
  (typeof import("#server/api/projects/[cuid]/research/domain/keywords.post"))["default"];

let sent: { path: string; body: Record<string, unknown> }[] = [];
/** The provider's `total_count`; undefined leaves it out of the answer. */
let totalCount: number | undefined = 42;

const transport: DataForSeoTransport = async (request) => {
  const path = new URL(request.url).pathname;
  const body = (
    JSON.parse(request.body ?? "[]") as Record<string, unknown>[]
  )[0]!;
  sent.push({ path, body });
  const items = path.endsWith("/relevant_pages/live")
    ? [
        {
          page_address: "https://example.org/a",
          metrics: { organic: { etv: 10, count: 3 } },
        },
      ]
    : path.endsWith("/domain_rank_overview/live")
      ? [{ metrics: { organic: { etv: 99, count: 7 } } }]
      : [
          {
            keyword_data: {
              keyword: "hotel jena",
              keyword_info: { search_volume: 90, cpc: 0.4 },
              keyword_properties: { keyword_difficulty: 20 },
            },
            ranked_serp_element: {
              serp_item: {
                rank_group: 3,
                etv: 12,
                url: "https://example.org/hotel",
              },
            },
          },
        ];
  return {
    status: 200,
    json: {
      status_code: 20000,
      cost: 0.0122,
      tasks: [
        {
          id: `task-${sent.length}`,
          status_code: 20000,
          cost: 0.0122,
          result: [
            { total_count: totalCount, items_count: items.length, items },
          ],
        },
      ],
    },
  };
};

async function seed() {
  await db.insert(dataforseoLocations).values({
    locationCode: DE,
    locationName: "Germany",
    countryIsoCode: "DE",
    locationType: "Country",
    defaultLanguageCode: "de",
    labsLanguageCodes: ["de"],
  });
  const owner = await makeUser();
  const stranger = await makeUser();
  const project = await makeProject({
    userId: owner.id,
    rootUrl: "https://example.com",
  });
  return { owner, stranger, project };
}

const body = (over: Record<string, unknown> = {}) => ({
  target: "example.org",
  locationCode: DE,
  languageCode: "de",
  ...over,
});

const failure = async (run: () => Promise<unknown>) => {
  try {
    await run();
  } catch (error) {
    return error as {
      statusCode: number;
      statusMessage?: string;
      data?: Record<string, unknown>;
    };
  }
  throw new Error("expected the endpoint to fail");
};

describeIntegration("domain research endpoints", () => {
  let keywords: Handler;
  let pages: Handler;
  let overview: Handler;
  let estimate: Handler;
  let exportRoute: Handler;
  let searches: Handler;
  let removeSearch: Handler;

  beforeAll(async () => {
    const route = "#server/api/projects/[cuid]/research";
    keywords = (await import(`${route}/domain/keywords.post`)).default;
    pages = (await import(`${route}/domain/pages.post`)).default;
    overview = (await import(`${route}/domain/overview.post`)).default;
    estimate = (await import(`${route}/domain/estimate.post`)).default;
    exportRoute = (await import(`${route}/domain/export.post`)).default;
    searches = (await import(`${route}/searches.get`)).default;
    removeSearch = (await import(`${route}/searches/[searchCuid].delete`))
      .default;
  });

  beforeEach(async () => {
    sent = [];
    totalCount = 42;
    process.env.DATAFORSEO_LOGIN = "test-login";
    process.env.DATAFORSEO_PASSWORD = "test-password";
    setDataForSeoTransport(transport);
    const redis = getRedis();
    const keys = await redis.keys("provider:*");
    if (keys.length > 0) await redis.del(...keys);
  });

  afterEach(() => {
    setDataForSeoTransport(null);
    Reflect.deleteProperty(process.env, "DATAFORSEO_LOGIN");
    Reflect.deleteProperty(process.env, "DATAFORSEO_PASSWORD");
  });

  it("answers 401 without a session, before reading anything", async () => {
    await withCleanDb(async () => {
      const { project } = await seed();
      await mockSession(null);
      for (const handler of [
        keywords,
        pages,
        overview,
        estimate,
        exportRoute,
      ]) {
        expect(
          await failure(() =>
            callEndpoint(handler, {
              params: { cuid: project.cuid },
              body: body({ kind: "overview" }),
            }),
          ),
        ).toMatchObject({ statusCode: 401 });
      }
      expect(sent).toHaveLength(0);
    });
  });

  it("answers 400 for a body that has a key it does not know or the wrong shape", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      await mockSession(owner.id);
      const call = (handler: Handler, payload: unknown) =>
        failure(() =>
          callEndpoint(handler, {
            params: { cuid: project.cuid },
            body: payload,
          }),
        );
      expect(await call(keywords, body({ unknown: 1 }))).toMatchObject({
        statusCode: 400,
      });
      // The pages table has no keyword filter.
      expect(
        await call(pages, body({ filters: { include: ["a"] } })),
      ).toMatchObject({ statusCode: 400 });
      expect(await call(overview, body({ maxCostUsd: "free" }))).toMatchObject({
        statusCode: 400,
      });
      expect(
        await call(keywords, body({ locationCode: 2_147_483_648 })),
      ).toMatchObject({ statusCode: 400 });
      expect(await call(keywords, { locationCode: DE })).toMatchObject({
        statusCode: 400,
      });
      expect(sent).toHaveLength(0);
    });
  });

  it("answers a foreign project with 404 on every route", async () => {
    await withCleanDb(async () => {
      const { stranger, project } = await seed();
      await mockSession(stranger.id);
      for (const handler of [keywords, pages, overview, estimate]) {
        expect(
          await failure(() =>
            callEndpoint(handler, {
              params: { cuid: project.cuid },
              body: body(handler === estimate ? { kind: "keywords" } : {}),
            }),
          ),
        ).toMatchObject({ statusCode: 404 });
      }
      expect(
        await failure(() =>
          callEndpoint(searches, {
            params: { cuid: project.cuid },
            query: { kind: "domain" },
          }),
        ),
      ).toMatchObject({ statusCode: 404 });
      expect(sent).toHaveLength(0);
    });
  });

  it("carries the service's refusals with their code and data", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      await mockSession(owner.id);
      const call = (handler: Handler, payload: unknown) =>
        failure(() =>
          callEndpoint(handler, {
            params: { cuid: project.cuid },
            body: payload,
          }),
        );

      expect(
        await call(keywords, body({ target: "192.168.0.1" })),
      ).toMatchObject({
        statusCode: 400,
        data: { code: "invalid_target", reason: "ip_address" },
      });
      expect(await call(keywords, body({ languageCode: "fr" }))).toMatchObject({
        statusCode: 422,
        data: { code: "market_not_covered" },
      });
      expect(await call(keywords, body({ pageSize: 75 }))).toMatchObject({
        statusCode: 400,
        data: { code: "invalid_page_size" },
      });
      expect(
        await call(
          keywords,
          body({
            target: "example.org/blog",
            filters: {
              include: ["a", "b", "c", "d", "e", "f"],
              volume: { min: 1, max: 2 },
            },
          }),
        ),
      ).toMatchObject({
        statusCode: 400,
        data: { code: "too_many_filters", count: 9, limit: 8 },
      });
      expect(await call(keywords, body({ search: "a\u0000b" }))).toMatchObject({
        statusCode: 400,
        data: { code: "invalid_filter" },
      });
      expect(await call(keywords, body({ maxCostUsd: 0 }))).toMatchObject({
        statusCode: 422,
        data: { code: "cost_above_max" },
      });
      expect(sent).toHaveLength(0);
    });
  });

  it("answers the tables, records the search and lists and removes it", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      await mockSession(owner.id);
      const params = { cuid: project.cuid };

      const totals = (await callEndpoint(overview, {
        params,
        body: body({ target: "https://www.example.org/blog/" }),
      })) as { organicKeywords: number; searchCuid: string };
      expect(totals.organicKeywords).toBe(7);

      const table = (await callEndpoint(keywords, {
        params,
        body: body({
          target: "https://www.example.org/blog/",
          sort: { key: "volume", dir: "desc" },
        }),
      })) as { rows: { keyword: string }[]; total: number; searchCuid: string };
      expect(table.rows.map((row) => row.keyword)).toEqual(["hotel jena"]);
      expect(table.total).toBe(42);
      expect(table.searchCuid).toBe(totals.searchCuid);

      const priced = (await callEndpoint(estimate, {
        params,
        body: body({
          kind: "keywords",
          target: "https://www.example.org/blog/",
        }),
      })) as { cached: boolean; expectedUsd: number };
      expect(priced.cached).toBe(false);

      const list = (await callEndpoint(searches, {
        params,
        query: { kind: "domain" },
      })) as { searches: { cuid: string; label: string }[] };
      expect(list.searches).toHaveLength(1);
      expect(list.searches[0]!.label).toBe("example.org/blog · Germany");

      expect(
        await callEndpoint(removeSearch, {
          params: { ...params, searchCuid: list.searches[0]!.cuid },
        }),
      ).toEqual({ removed: true });
      expect(
        (
          (await callEndpoint(searches, {
            params,
            query: { kind: "domain" },
          })) as { searches: unknown[] }
        ).searches,
      ).toHaveLength(0);
    });
  });

  it("exports the loaded pages as a file with its counts in headers, and never pays", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      await mockSession(owner.id);
      const params = { cuid: project.cuid };
      await callEndpoint(keywords, { params, body: body() });
      const entries = (await db.select().from(providerCostEntries)).length;
      const calls = sent.length;

      const file = await callEndpointWithResponse<string>(exportRoute, {
        params,
        body: body({
          table: "keywords",
          pages: [1],
          format: "csv",
          locale: "en",
        }),
      });
      expect(file.headers["content-type"]).toBe("text/csv; charset=utf-8");
      expect(file.headers["content-disposition"]).toContain("domain-keywords");
      expect(file.headers["x-export-rows"]).toBe("1");
      expect(file.headers["x-export-total"]).toBe("42");
      expect(file.headers["x-export-truncated"]).toBe("false");
      expect(file.body).toContain("hotel jena");

      expect(
        await failure(() =>
          callEndpoint(exportRoute, {
            params,
            body: body({
              table: "keywords",
              pages: [1, 2],
              format: "csv",
              locale: "en",
            }),
          }),
        ),
      ).toMatchObject({ statusCode: 409, data: { code: "result_expired" } });
      expect(sent).toHaveLength(calls);
      expect(await db.select().from(providerCostEntries)).toHaveLength(entries);
    });
  });

  it("counts the exported rows when the provider names no total", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      await mockSession(owner.id);
      const params = { cuid: project.cuid };
      totalCount = undefined;
      await callEndpoint(keywords, { params, body: body() });
      const file = await callEndpointWithResponse<string>(exportRoute, {
        params,
        body: body({
          table: "keywords",
          pages: [1],
          format: "csv",
          locale: "en",
        }),
      });
      expect(file.headers["x-export-total"]).toBe("1");
    });
  });

  it("refuses an address search that decodes to a control character", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      await mockSession(owner.id);
      const params = { cuid: project.cuid };
      for (const search of ["%00", "a%0Ab"]) {
        expect(
          await failure(() =>
            callEndpoint(pages, { params, body: body({ search }) }),
          ),
        ).toMatchObject({ statusCode: 400, data: { code: "invalid_filter" } });
      }
      expect(sent).toHaveLength(0);
    });
  });

  it("reopens a stored page after its cache time, free, and refuses strangers and unknown pages", async () => {
    await withCleanDb(async () => {
      const { default: reopen } =
        await import("#server/api/projects/[cuid]/research/domain/reopen.post");
      const { owner, stranger, project } = await seed();
      const params = { cuid: project.cuid };
      const request = body({ kind: "keywords" });
      await mockSession(null);
      expect(
        await failure(() => callEndpoint(reopen, { params, body: request })),
      ).toMatchObject({ statusCode: 401 });

      await mockSession(owner.id);
      await callEndpoint(keywords, { params, body: body() });
      await ageAnswers();
      const calls = sent.length;

      expect(
        await callEndpoint(reopen, { params, body: request }),
      ).toMatchObject({ stale: true, cached: true, costUsd: 0, total: 42 });
      expect(
        await failure(() =>
          callEndpoint(reopen, { params, body: { ...request, page: 2 } }),
        ),
      ).toMatchObject({ statusCode: 409, data: { code: "result_expired" } });
      expect(
        await failure(() =>
          callEndpoint(reopen, { params, body: { ...request, extra: 1 } }),
        ),
      ).toMatchObject({ statusCode: 400 });
      await mockSession(stranger.id);
      expect(
        await failure(() => callEndpoint(reopen, { params, body: request })),
      ).toMatchObject({ statusCode: 404 });
      expect(sent).toHaveLength(calls);
    });
  });
});
