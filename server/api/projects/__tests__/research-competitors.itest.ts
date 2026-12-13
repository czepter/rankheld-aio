import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { dataforseoLocations } from "#server/db/schema.postgres";
import { getRedis } from "#server/infra/redis";
import { setDataForSeoTransport } from "#server/infra/provider/dataforseo-http";
import {
  fakeTransport,
  newFake,
  rankedItem,
  type FakeBehaviour,
} from "#server/test/competitor-fake-transport";
import {
  callEndpoint,
  callEndpointWithResponse,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

const DE = 2276;
type Handler =
  (typeof import("#server/api/projects/[cuid]/research/competitors/index.post"))["default"];

let fake: FakeBehaviour;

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

const discoveryBody = (over: Record<string, unknown> = {}) => ({
  keywords: ["wärmepumpe kosten", "wärmepumpe preis"],
  locationCode: DE,
  languageCode: "de",
  ...over,
});
const gapBody = (over: Record<string, unknown> = {}) => ({
  competitors: ["rivale.de"],
  locationCode: DE,
  languageCode: "de",
  ...over,
});

describeIntegration("competitor research endpoints", () => {
  const h = {} as Record<
    | "discoveryEstimate"
    | "discoveryRun"
    | "discoveryAdd"
    | "discoveryExport"
    | "discoveryOpen"
    | "gapEstimate"
    | "gapRun"
    | "gapExport"
    | "gapOpen",
    Handler
  >;

  beforeAll(async () => {
    const route = "#server/api/projects/[cuid]/research";
    h.discoveryEstimate = (
      await import(`${route}/competitors/estimate.post`)
    ).default;
    h.discoveryRun = (await import(`${route}/competitors/index.post`)).default;
    h.discoveryAdd = (await import(`${route}/competitors/add.post`)).default;
    h.discoveryExport = (
      await import(`${route}/competitors/export.post`)
    ).default;
    h.discoveryOpen = (
      await import(`${route}/competitors/searches/[searchCuid].get`)
    ).default;
    h.gapEstimate = (
      await import(`${route}/keyword-gap/estimate.post`)
    ).default;
    h.gapRun = (await import(`${route}/keyword-gap/index.post`)).default;
    h.gapExport = (await import(`${route}/keyword-gap/export.post`)).default;
    h.gapOpen = (
      await import(`${route}/keyword-gap/searches/[searchCuid].get`)
    ).default;
  });

  beforeEach(async () => {
    fake = newFake();
    fake.competitors = [
      {
        domain: "rivale.de",
        avg_position: 3,
        etv: 500,
        keywords_count: 2,
        visibility: 0.4,
      },
    ];
    fake.ranked.set("example.com", {
      total: 1,
      item: () => rankedItem("shared", 5),
    });
    fake.ranked.set("rivale.de", {
      total: 2,
      item: (i) => rankedItem(i === 0 ? "shared" : "theirs only", i + 1),
    });
    process.env.DATAFORSEO_LOGIN = "test-login";
    process.env.DATAFORSEO_PASSWORD = "test-password";
    setDataForSeoTransport(fakeTransport(fake));
    const redis = getRedis();
    const keys = await redis.keys("provider:*");
    if (keys.length > 0) await redis.del(...keys);
  });

  afterEach(() => {
    setDataForSeoTransport(null);
    Reflect.deleteProperty(process.env, "DATAFORSEO_LOGIN");
    Reflect.deleteProperty(process.env, "DATAFORSEO_PASSWORD");
  });

  /** Every route with a body that is valid for it. */
  const all = (searchCuid = "x") =>
    [
      ["discoveryEstimate", { body: discoveryBody() }],
      ["discoveryRun", { body: discoveryBody() }],
      ["discoveryAdd", { body: { domains: ["a.de"] } }],
      [
        "discoveryExport",
        { body: { searchCuid, format: "csv", locale: "en" } },
      ],
      ["discoveryOpen", { params: { searchCuid } }],
      ["gapEstimate", { body: gapBody() }],
      ["gapRun", { body: gapBody() }],
      ["gapExport", { body: { searchCuid, format: "csv", locale: "en" } }],
      ["gapOpen", { params: { searchCuid } }],
    ] as const;

  it("answers 401 without a session on all nine routes, before reading anything", async () => {
    await withCleanDb(async () => {
      const { project } = await seed();
      await mockSession(null);
      for (const [name, options] of all()) {
        expect(
          await failure(() =>
            callEndpoint(h[name], {
              ...options,
              params: {
                cuid: project.cuid,
                ...("params" in options ? options.params : {}),
              },
            }),
          ),
          name,
        ).toMatchObject({ statusCode: 401 });
      }
      expect(fake.sent).toHaveLength(0);
    });
  });

  it("answers a foreign project with 404 on all nine routes and sends nothing", async () => {
    await withCleanDb(async () => {
      const { stranger, project } = await seed();
      await mockSession(stranger.id);
      for (const [name, options] of all()) {
        expect(
          await failure(() =>
            callEndpoint(h[name], {
              ...options,
              params: {
                cuid: project.cuid,
                ...("params" in options ? options.params : {}),
              },
            }),
          ),
          name,
        ).toMatchObject({ statusCode: 404 });
      }
      expect(fake.sent).toHaveLength(0);
    });
  });

  it("answers 400 for a body with an unknown key or the wrong shape", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      await mockSession(owner.id);
      const call = (name: keyof typeof h, body: unknown) =>
        failure(() =>
          callEndpoint(h[name], { params: { cuid: project.cuid }, body }),
        );
      const bodies: [keyof typeof h, unknown][] = [
        ["discoveryEstimate", discoveryBody({ unknown: 1 })],
        ["discoveryRun", discoveryBody({ maxCostUsd: "free" })],
        ["discoveryRun", { locationCode: DE }],
        ["discoveryAdd", { domains: [] }],
        ["discoveryAdd", { domains: "a.de" }],
        ["discoveryExport", { searchCuid: "x", format: "xlsx", locale: "en" }],
        ["gapEstimate", gapBody({ competitors: "rivale.de" })],
        ["gapRun", gapBody({ rowsPerDomain: "many" })],
        ["gapRun", gapBody({ view: { tab: "everything" } })],
        ["gapExport", { searchCuid: "x", format: "csv", locale: "fr" }],
      ];
      for (const [name, body] of bodies) {
        expect(
          await call(name, body),
          `${name} ${JSON.stringify(body)}`,
        ).toMatchObject({
          statusCode: 400,
        });
      }
      expect(fake.sent).toHaveLength(0);
    });
  });

  it("answers 400, not 500, for an id with a NUL byte and a location code above the integer range", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      await mockSession(owner.id);
      const nul = "abc\u0000def";
      for (const name of ["discoveryExport", "gapExport"] as const) {
        expect(
          await failure(() =>
            callEndpoint(h[name], {
              params: { cuid: project.cuid },
              body: { searchCuid: nul, format: "csv", locale: "en" },
            }),
          ),
          name,
        ).toMatchObject({ statusCode: 400 });
      }
      for (const name of ["discoveryOpen", "gapOpen"] as const) {
        expect(
          await failure(() =>
            callEndpoint(h[name], {
              params: { cuid: project.cuid, searchCuid: nul },
            }),
          ),
          name,
        ).toMatchObject({ statusCode: 400 });
        expect(
          await failure(() =>
            callEndpoint(h[name], {
              params: { cuid: nul, searchCuid: "x" },
            }),
          ),
          `${name} project`,
        ).toMatchObject({ statusCode: 400 });
      }
      for (const [name, body] of [
        ["discoveryEstimate", discoveryBody({ locationCode: 2_147_483_648 })],
        ["discoveryRun", discoveryBody({ locationCode: 2_147_483_648 })],
        ["gapEstimate", gapBody({ locationCode: 2_147_483_648 })],
        ["gapRun", gapBody({ locationCode: 2_147_483_648 })],
      ] as const) {
        expect(
          await failure(() =>
            callEndpoint(h[name], { params: { cuid: project.cuid }, body }),
          ),
          name,
        ).toMatchObject({ statusCode: 400 });
      }
      expect(fake.sent).toHaveLength(0);
    });
  });

  it("carries the service's refusals with their code", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      await mockSession(owner.id);
      const call = (name: keyof typeof h, body: unknown) =>
        failure(() =>
          callEndpoint(h[name], { params: { cuid: project.cuid }, body }),
        );
      expect(
        await call(
          "discoveryRun",
          discoveryBody({
            keywords: Array.from({ length: 101 }, (_, i) => `keyword ${i}`),
          }),
        ),
      ).toMatchObject({ statusCode: 400, data: { code: "too_many_keywords" } });
      expect(
        await call(
          "gapRun",
          gapBody({ competitors: ["a.de", "b.de", "c.de", "d.de"] }),
        ),
      ).toMatchObject({
        statusCode: 400,
        data: { code: "too_many_competitors" },
      });
      expect(
        await call("gapRun", gapBody({ competitors: ["example.com"] })),
      ).toMatchObject({ data: { code: "own_domain_as_competitor" } });
      expect(
        await call("discoveryRun", discoveryBody({ languageCode: "fr" })),
      ).toMatchObject({
        statusCode: 422,
        data: { code: "market_not_covered" },
      });
      expect(
        await call("gapRun", gapBody({ languageCode: "fr" })),
      ).toMatchObject({
        statusCode: 422,
        data: { code: "market_not_covered" },
      });
      expect(
        await call("discoveryRun", { ...discoveryBody(), maxCostUsd: 0.001 }),
      ).toMatchObject({ statusCode: 422, data: { code: "cost_above_max" } });
      expect(fake.sent).toHaveLength(0);
    });
  });

  it("runs, estimates, reopens, exports and adds for the owner", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      await mockSession(owner.id);
      const params = { cuid: project.cuid };

      // discovery
      const estimate = await callEndpoint<{
        units: number;
        amountsVisible: boolean;
      }>(h.discoveryEstimate, { params, body: discoveryBody() });
      expect(estimate).toMatchObject({ units: 1, amountsVisible: true });
      const found = await callEndpoint<{
        searchCuid: string;
        domains: { domain: string; status: string }[];
      }>(h.discoveryRun, { params, body: discoveryBody() });
      expect(found.domains.map((d) => d.domain)).toEqual(["rivale.de"]);
      const reopened = await callEndpoint<{ expired: boolean }>(
        h.discoveryOpen,
        {
          params: { ...params, searchCuid: found.searchCuid },
        },
      );
      expect(reopened.expired).toBe(false);
      const file = await callEndpointWithResponse<string>(h.discoveryExport, {
        params,
        body: { searchCuid: found.searchCuid, format: "csv", locale: "en" },
      });
      expect(file.headers["content-type"]).toBe("text/csv; charset=utf-8");
      expect(file.body).toContain("rivale.de");
      const added = await callEndpoint<{ added: { domain: string }[] }>(
        h.discoveryAdd,
        { params, body: { domains: ["rivale.de"] } },
      );
      expect(added.added.map((a) => a.domain)).toEqual(["rivale.de"]);

      // keyword gap
      const gapEstimate = await callEndpoint<{ units: number }>(h.gapEstimate, {
        params,
        body: gapBody(),
      });
      expect(gapEstimate.units).toBeGreaterThan(0);
      const gap = await callEndpoint<{
        searchCuid: string;
        counts: { missing: number };
        rows: { certain: boolean }[];
      }>(h.gapRun, { params, body: gapBody() });
      expect(gap.counts.missing).toBe(1);
      expect(gap.rows.every((row) => row.certain)).toBe(true);
      const gapOpened = await callEndpoint<{ expired: boolean }>(h.gapOpen, {
        params: { ...params, searchCuid: gap.searchCuid },
      });
      expect(gapOpened.expired).toBe(false);
      const gapFile = await callEndpointWithResponse<string>(h.gapExport, {
        params,
        body: {
          searchCuid: gap.searchCuid,
          format: "tsv",
          locale: "de",
          view: "missing",
        },
      });
      expect(gapFile.headers["content-type"]).toBe(
        "text/tab-separated-values; charset=utf-8",
      );
      expect(gapFile.headers["x-export-rows"]).toBe("1");
      expect(gapFile.body).toContain("theirs only");
    });
  });
});
