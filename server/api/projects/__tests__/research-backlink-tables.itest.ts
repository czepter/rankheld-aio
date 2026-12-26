import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { providerCostEntries, user } from "#server/db/schema.postgres";
import { setDataForSeoTransport } from "#server/infra/provider/dataforseo-http";
import {
  callEndpoint,
  callEndpointWithResponse,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { clearProviderRedis } from "#server/test/backlinks-fake-provider";
import {
  createTablesFakeProvider,
  linksFrom,
  makeLink,
} from "#server/test/backlink-tables-fake-provider";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

const { updateInstanceSettings } =
  await import("#server/services/settings/instance-settings");

type Handler =
  (typeof import("#server/api/projects/[cuid]/research/backlinks/links.post"))["default"];

const fake = createTablesFakeProvider();

async function seed() {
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
  await updateInstanceSettings("admin-1", { "backlinks.enabled": true });
  const owner = await makeUser();
  const stranger = await makeUser();
  const project = await makeProject({
    userId: owner.id,
    rootUrl: "https://example.com",
  });
  return { owner, stranger, project };
}

const body = (over: Record<string, unknown> = {}) => ({
  target: "example.com",
  scope: "subdomains",
  ...over,
});

const failure = async (run: () => Promise<unknown>) => {
  try {
    await run();
  } catch (error) {
    return error as {
      statusCode: number;
      data?: Record<string, unknown>;
    };
  }
  throw new Error("expected the endpoint to fail");
};

describeIntegration("backlink table endpoints", () => {
  let links: Handler;
  let domains: Handler;
  let pages: Handler;
  let estimate: Handler;
  let reopen: Handler;
  let exportRoute: Handler;

  beforeAll(async () => {
    const route = "#server/api/projects/[cuid]/research/backlinks";
    links = (await import(`${route}/links.post`)).default;
    domains = (await import(`${route}/referring-domains.post`)).default;
    pages = (await import(`${route}/pages.post`)).default;
    estimate = (await import(`${route}/estimate.post`)).default;
    reopen = (await import(`${route}/tables/reopen.post`)).default;
    exportRoute = (await import(`${route}/tables/export.post`)).default;
  });

  beforeEach(async () => {
    fake.reset();
    process.env.DATAFORSEO_LOGIN = "test-login";
    process.env.DATAFORSEO_PASSWORD = "test-password";
    setDataForSeoTransport(fake.transport);
    await clearProviderRedis();
  });

  afterEach(() => {
    setDataForSeoTransport(null);
    Reflect.deleteProperty(process.env, "DATAFORSEO_LOGIN");
    Reflect.deleteProperty(process.env, "DATAFORSEO_PASSWORD");
  });

  const payloadFor = (handler: Handler) =>
    handler === estimate
      ? body({ kind: "links" })
      : handler === reopen
        ? body({ table: "links" })
        : handler === exportRoute
          ? body({
              table: "links",
              load: "loaded",
              pages: [1],
              format: "csv",
              locale: "en",
            })
          : body();

  it("answers 401 without a session, before reading anything", async () => {
    await withCleanDb(async () => {
      const { project } = await seed();
      await mockSession(null);
      for (const handler of [
        links,
        domains,
        pages,
        estimate,
        reopen,
        exportRoute,
      ]) {
        expect(
          await failure(() =>
            callEndpoint(handler, {
              params: { cuid: project.cuid },
              body: payloadFor(handler),
            }),
          ),
        ).toMatchObject({ statusCode: 401 });
      }
      expect(fake.sent).toHaveLength(0);
    });
  });

  it("answers a foreign project with 404 on every route and sends nothing", async () => {
    await withCleanDb(async () => {
      const { stranger, project } = await seed();
      await mockSession(stranger.id);
      for (const handler of [
        links,
        domains,
        pages,
        estimate,
        reopen,
        exportRoute,
      ]) {
        expect(
          await failure(() =>
            callEndpoint(handler, {
              params: { cuid: project.cuid },
              body: payloadFor(handler),
            }),
          ),
        ).toMatchObject({ statusCode: 404 });
      }
      expect(fake.sent).toHaveLength(0);
    });
  });

  it("answers 400 for a body with an unknown key or the wrong shape, and for every invalid parameter", async () => {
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
      const cases: [Handler, unknown][] = [
        [links, body({ unknown: 1 })],
        [links, body({ maxCostUsd: "free" })],
        [links, { scope: "subdomains" }],
        [links, body({ pageSize: 25 })],
        [links, body({ page: 99_999 })],
        [links, body({ sort: { key: "nope", dir: "asc" } })],
        [links, body({ filters: { include: ["a\u0000"] } })],
        [links, body({ filters: { include: ["a\uD800"] } })],
        [links, body({ filters: { include: ["a%00"] } })],
        [pages, body({ filters: { search: "%00" } })],
        [links, body({ scope: "folder", target: "example.com/blog/" })],
        [domains, body({ filters: { follow: "follow" } })],
        [pages, body({ scope: "url", target: "https://example.com/a" })],
        [pages, body({ mode: "all" })],
        [estimate, body({ kind: "nope" })],
        [reopen, body({ table: "nope" })],
        [
          exportRoute,
          body({ table: "links", load: "loaded", format: "xls", locale: "en" }),
        ],
        [
          exportRoute,
          body({ table: "links", load: "all", format: "csv", locale: "en" }),
        ],
        [
          exportRoute,
          body({
            table: "broken_pages",
            target: "other.org",
            load: "all",
            rows: 10,
            format: "csv",
            locale: "en",
          }),
        ],
      ];
      for (const [index, [handler, payload]] of cases.entries()) {
        const error = await call(handler, payload);
        expect({ index, status: error.statusCode }).toEqual({
          index,
          status: 400,
        });
      }
      expect(fake.sent).toHaveLength(0);
      expect(fake.refused).toHaveLength(0);
      expect(await db.select().from(providerCostEntries)).toHaveLength(0);
    });
  });

  it("serves a page of each table, estimates, reopens and exports it", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      await mockSession(owner.id);
      const params = { cuid: project.cuid };

      const priced = (await callEndpoint(estimate, {
        params,
        body: body({ kind: "links", pageSize: 50 }),
      })) as { cached: boolean; maxUsd: number };
      expect(priced.cached).toBe(false);
      expect(fake.sent).toHaveLength(0);

      const first = (await callEndpoint(links, {
        params,
        body: body({
          pageSize: 50,
          sort: { key: "linkAuthority", dir: "desc" },
          maxCostUsd: priced.maxUsd,
        }),
      })) as { rows: unknown[]; total: number; cached: boolean };
      expect(first.rows.length).toBeGreaterThan(0);
      expect(first.cached).toBe(false);

      const domainPage = (await callEndpoint(domains, {
        params,
        body: body(),
      })) as { rows: { domain: string }[] };
      expect(domainPage.rows.map((r) => r.domain)).toContain("alpha.org");

      const pagePage = (await callEndpoint(pages, {
        params,
        body: body(),
      })) as { rows: unknown[]; isOwnDomain: boolean };
      expect(pagePage.isOwnDomain).toBe(true);
      expect(pagePage.rows).toHaveLength(3);

      const sent = fake.sent.length;
      const reopened = (await callEndpoint(reopen, {
        params,
        body: body({
          table: "links",
          pageSize: 50,
          sort: { key: "linkAuthority", dir: "desc" },
        }),
      })) as { rows: unknown[]; cached: boolean };
      expect(reopened.rows).toEqual(first.rows);
      expect(reopened.cached).toBe(true);

      const file = await callEndpointWithResponse<string>(exportRoute, {
        params,
        body: body({
          table: "links",
          load: "loaded",
          pages: [1],
          pageSize: 50,
          sort: { key: "linkAuthority", dir: "desc" },
          format: "csv",
          locale: "en",
        }),
      });
      expect(file.headers["content-type"]).toBe("text/csv; charset=utf-8");
      expect(file.headers["x-export-rows"]).toBe(String(first.rows.length));
      expect(file.headers["x-export-truncated"]).toBe("false");
      expect(file.body).toContain("Source URL");
      expect(fake.sent).toHaveLength(sent);
    });
  });

  it("exports the loaded pages with each row once when the data moved between them", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      await mockSession(owner.id);
      const params = { cuid: project.cuid };
      fake.links = linksFrom("many.example", 120).map((link, i) => ({
        ...link,
        page_from_rank: 500 - i,
      }));
      const view = {
        mode: "all",
        pageSize: 50,
        sort: { key: "linkAuthority", dir: "desc" },
      };
      const loadPage = async (page: number) => {
        const priced = (await callEndpoint(estimate, {
          params,
          body: body({ kind: "links", ...view, page }),
        })) as { maxUsd: number };
        return (await callEndpoint(links, {
          params,
          body: body({ ...view, page, maxCostUsd: priced.maxUsd }),
        })) as { rows: { sourceUrl: string }[] };
      };

      const first = await loadPage(1);
      /* A new link ranks first: the last row of page 1 is now on page 2. */
      fake.links = [
        makeLink({
          domain_from: "new.example",
          url_from: "https://new.example/top",
          page_from_rank: 999,
        }),
        ...fake.links,
      ];
      const second = await loadPage(2);
      expect(second.rows[0]!.sourceUrl).toBe(first.rows.at(-1)!.sourceUrl);

      const file = await callEndpointWithResponse<string>(exportRoute, {
        params,
        body: body({
          ...view,
          table: "links",
          load: "loaded",
          pages: [1, 2],
          format: "csv",
          locale: "en",
        }),
      });
      expect(file.headers["x-export-rows"]).toBe("99");
      expect(file.body.split(first.rows.at(-1)!.sourceUrl).length - 1).toBe(1);
    });
  });

  it("exports 'Alle laden' with the cost and the truncation in headers", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      await mockSession(owner.id);
      fake.failCall = { 1: 50000 };
      fake.links = Array.from({ length: 1200 }, (_, i) => ({
        ...fake.links[0]!,
        domain_from: `d${i}.org`,
        url_from: `https://d${i}.org/p`,
      }));
      const file = await callEndpointWithResponse<string>(exportRoute, {
        params: { cuid: project.cuid },
        body: body({
          table: "links",
          load: "all",
          rows: 1200,
          format: "tsv",
          locale: "de",
          maxCostUsd: 10,
        }),
      });
      expect(file.headers["content-type"]).toBe(
        "text/tab-separated-values; charset=utf-8",
      );
      expect(file.headers["x-export-rows"]).toBe("500");
      expect(file.headers["x-export-truncated"]).toBe("true");
      expect(file.headers["x-export-missing"]).toBe("700");
      expect(file.headers["x-export-stop"]).not.toBe("");
      expect(Number(file.headers["x-export-cost"])).toBeGreaterThan(0);
    });
  });

  it("asks to confirm 'Alle laden' and buys nothing once the connection is closed", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      await mockSession(owner.id);
      fake.links = Array.from({ length: 1200 }, (_, i) => ({
        ...fake.links[0]!,
        domain_from: `d${i}.org`,
        url_from: `https://d${i}.org/p`,
      }));
      const params = { cuid: project.cuid };
      const all = body({
        table: "links",
        load: "all",
        mode: "all",
        rows: 1200,
        format: "csv",
        locale: "en",
      });
      expect(
        await failure(() => callEndpoint(exportRoute, { params, body: all })),
      ).toMatchObject({
        statusCode: 400,
        data: { code: "confirm_required" },
      });
      expect(fake.sent).toHaveLength(0);

      const file = await callEndpointWithResponse<string>(exportRoute, {
        params,
        body: { ...all, maxCostUsd: 10 },
        clientGone: () => fake.sent.length >= 1,
      });
      expect(fake.sent).toHaveLength(1);
      expect(file.headers["x-export-stop"]).toBe("client_gone");
      expect(file.headers["x-export-rows"]).toBe("500");
    });
  });

  it("answers 409 for a page that was never loaded and 503 when the feature is off", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      await mockSession(owner.id);
      expect(
        await failure(() =>
          callEndpoint(reopen, {
            params: { cuid: project.cuid },
            body: body({ table: "links" }),
          }),
        ),
      ).toMatchObject({ statusCode: 409, data: { code: "result_expired" } });
      await updateInstanceSettings("admin-1", { "backlinks.enabled": false });
      expect(
        await failure(() =>
          callEndpoint(links, { params: { cuid: project.cuid }, body: body() }),
        ),
      ).toMatchObject({ statusCode: 503 });
      expect(fake.sent).toHaveLength(0);
    });
  });
});
