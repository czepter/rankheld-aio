// The RANKH-62 routes through the real handlers: brand rules (GET, PUT,
// preview), biggest changes, the country list and the brand split chart.
// Auth, ownership and input validation; the SQL is covered by the service
// tests. TEST_DATABASE_URL only.

import { beforeAll, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  makeDailyCountry,
  makeDailyQuery,
  makeGscProperty,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));
vi.mock("#server/services/gsc/brand-rollup-enqueue", () => ({
  enqueueBrandRollup: vi.fn(async () => undefined),
}));

type Handler = import("h3").EventHandler;

describeIntegration("RANKH-62 routes", () => {
  const handlers: Record<string, Handler> = {};

  beforeAll(async () => {
    const base = "#server/api/projects/[cuid]";
    handlers.get = (await import(`${base}/brand-rules/index.get`)).default;
    handlers.put = (await import(`${base}/brand-rules/index.put`)).default;
    handlers.preview = (
      await import(`${base}/brand-rules/preview.post`)
    ).default;
    handlers.changes = (
      await import(`${base}/search-console/changes.get`)
    ).default;
    handlers.countries = (
      await import(`${base}/search-console/countries.get`)
    ).default;
    handlers.split = (
      await import(`${base}/search-console/brand-split.get`)
    ).default;
  });

  const seed = async () => {
    const owner = await makeUser();
    const project = await makeProject({ userId: owner.id, name: "Routes" });
    const property = await makeGscProperty({
      projectId: project.id,
      userId: owner.id,
    });
    return { owner, project, property };
  };

  const everyRoute = (cuid: string) => [
    { name: "get", options: { params: { cuid } } },
    {
      name: "put",
      options: { params: { cuid }, method: "PUT", body: { rules: [] } },
    },
    {
      name: "preview",
      options: { params: { cuid }, method: "POST", body: { rules: [] } },
    },
    {
      name: "changes",
      options: { params: { cuid }, query: { dimension: "query" } },
    },
    { name: "countries", options: { params: { cuid } } },
    { name: "split", options: { params: { cuid } } },
  ];

  it("answers 401 without a session on every route", async () => {
    await withCleanDb(async () => {
      const { project } = await seed();
      await mockSession(null);
      for (const route of everyRoute(project.cuid)) {
        await expect(
          callEndpoint(handlers[route.name]!, route.options),
          route.name,
        ).rejects.toMatchObject({ statusCode: 401 });
      }
    });
  });

  it("answers 404 for a project of someone else on every route", async () => {
    await withCleanDb(async () => {
      const { project } = await seed();
      const stranger = await makeUser();
      await mockSession(stranger.id);
      for (const route of everyRoute(project.cuid)) {
        await expect(
          callEndpoint(handlers[route.name]!, route.options),
          route.name,
        ).rejects.toMatchObject({ statusCode: 404 });
      }
    });
  });

  it("saves and reads the rules, and rejects a bad body with 400", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      await mockSession(owner.id);

      const saved = await callEndpoint<{
        rules: unknown[];
        hasBrandTerms: boolean;
      }>(handlers.put!, {
        params: { cuid: project.cuid },
        method: "PUT",
        body: { rules: [{ effect: "brand", mode: "exact", term: "x y" }] },
      });
      expect(saved.rules).toEqual([
        { effect: "brand", mode: "exact", term: "x y" },
      ]);
      expect(
        await callEndpoint(handlers.get!, { params: { cuid: project.cuid } }),
      ).toMatchObject({ rules: saved.rules });

      for (const body of [
        { rules: [{ effect: "maybe", mode: "exact", term: "x" }] },
        { rules: [{ effect: "brand", mode: "regex", term: "x" }] },
        { rules: "nope" },
        { rules: [], extra: 1 },
      ]) {
        await expect(
          callEndpoint(handlers.put!, {
            params: { cuid: project.cuid },
            method: "PUT",
            body,
          }),
        ).rejects.toMatchObject({ statusCode: 400 });
      }

      await expect(
        callEndpoint(handlers.put!, {
          params: { cuid: project.cuid },
          method: "PUT",
          body: {
            rules: Array.from({ length: 51 }, (_, i) => ({
              effect: "brand",
              mode: "exact",
              term: `t${i}`,
            })),
          },
        }),
      ).rejects.toMatchObject({
        statusCode: 400,
        statusMessage: expect.stringContaining("50"),
      });
    });
  });

  it("previews a draft", async () => {
    await withCleanDb(async () => {
      const { owner, project, property } = await seed();
      await mockSession(owner.id);
      const today = new Date().toISOString().slice(0, 10);
      await makeDailyQuery({
        propertyId: property.id,
        date: today,
        query: "acme login",
        clicks: 5,
        impressions: 50,
      });
      const preview = await callEndpoint<{
        queries: { query: string }[];
        matchedQueries: number;
      }>(handlers.preview!, {
        params: { cuid: project.cuid },
        method: "POST",
        body: { rules: [{ effect: "brand", mode: "contains", term: "acme" }] },
      });
      expect(preview.matchedQueries).toBe(1);
      expect(preview.queries.map((row) => row.query)).toEqual(["acme login"]);
    });
  });

  it("requires a valid dimension for the changes route", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      await mockSession(owner.id);
      for (const dimension of [undefined, "keyword", ""]) {
        await expect(
          callEndpoint(handlers.changes!, {
            params: { cuid: project.cuid },
            query: dimension === undefined ? {} : { dimension },
          }),
        ).rejects.toMatchObject({ statusCode: 400 });
      }
      const ok = await callEndpoint<{ dimension: string; gained: unknown[] }>(
        handlers.changes!,
        {
          params: { cuid: project.cuid },
          query: {
            dimension: "page",
            startDate: "2026-07-15",
            endDate: "2026-07-28",
          },
        },
      );
      expect(ok).toMatchObject({ dimension: "page", gained: [] });
    });
  });

  it("lists the countries of the range", async () => {
    await withCleanDb(async () => {
      const { owner, project, property } = await seed();
      await mockSession(owner.id);
      await makeDailyCountry({
        propertyId: property.id,
        date: "2026-07-20",
        country: "deu",
        clicks: 3,
      });
      const response = await callEndpoint<{ countries: { code: string }[] }>(
        handlers.countries!,
        {
          params: { cuid: project.cuid },
          query: { startDate: "2026-07-01", endDate: "2026-07-28" },
        },
      );
      expect(response.countries.map((row) => row.code)).toEqual(["deu"]);
    });
  });

  it("the split route reports 'rebuilding' before the first rollup", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      await mockSession(owner.id);
      await callEndpoint(handlers.put!, {
        params: { cuid: project.cuid },
        method: "PUT",
        body: {
          rules: [{ effect: "brand", mode: "contains", term: "routes" }],
        },
      });
      const response = await callEndpoint<{ status: string }>(handlers.split!, {
        params: { cuid: project.cuid },
        query: { startDate: "2026-07-01", endDate: "2026-07-28" },
      });
      expect(response.status).toBe("rebuilding");
    });
  });
});
