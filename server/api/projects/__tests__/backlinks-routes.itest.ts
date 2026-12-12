import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { user } from "#server/db/schema.postgres";
import { setDataForSeoTransport } from "#server/infra/provider/dataforseo-http";
import {
  callEndpoint,
  callEndpointWithResponse,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  clearProviderRedis,
  createFakeProvider,
} from "#server/test/backlinks-fake-provider";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

const { updateInstanceSettings } =
  await import("#server/services/settings/instance-settings");

type Handler =
  (typeof import("#server/api/projects/[cuid]/research/backlinks/summary.post"))["default"];

const fake = createFakeProvider();

async function seed(enabled = true) {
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
  if (enabled)
    await updateInstanceSettings("admin-1", { "backlinks.enabled": true });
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
      statusMessage?: string;
      data?: Record<string, unknown>;
    };
  }
  throw new Error("expected the endpoint to fail");
};

describeIntegration("backlink endpoints", () => {
  let summary: Handler;
  let history: Handler;
  let reopen: Handler;
  let estimate: Handler;
  let exportRoute: Handler;
  let archiveGet: Handler;
  let archivePut: Handler;

  beforeAll(async () => {
    const route = "#server/api/projects/[cuid]";
    summary = (await import(`${route}/research/backlinks/summary.post`))
      .default;
    history = (await import(`${route}/research/backlinks/history.post`))
      .default;
    reopen = (await import(`${route}/research/backlinks/reopen.post`)).default;
    estimate = (await import(`${route}/research/backlinks/estimate.post`))
      .default;
    exportRoute = (await import(`${route}/research/backlinks/export.post`))
      .default;
    archiveGet = (await import(`${route}/backlinks/archive.get`)).default;
    archivePut = (await import(`${route}/backlinks/archive.put`)).default;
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

  it("answers 401 without a session on every route, before reading anything", async () => {
    await withCleanDb(async () => {
      const { project } = await seed();
      await mockSession(null);
      const handlers = [
        summary,
        history,
        reopen,
        estimate,
        exportRoute,
        archiveGet,
        archivePut,
      ];
      for (const handler of handlers) {
        expect(
          await failure(() =>
            callEndpoint(handler, {
              params: { cuid: project.cuid },
              body: { target: "example.org", kind: "summary", interval: "off" },
            }),
          ),
        ).toMatchObject({ statusCode: 401 });
      }
      expect(fake.sent).toHaveLength(0);
    });
  });

  it("answers a foreign project with 404 on every route", async () => {
    await withCleanDb(async () => {
      const { stranger, project } = await seed();
      await mockSession(stranger.id);
      const bodies: [Handler, unknown][] = [
        [summary, { target: "example.org" }],
        [history, { target: "example.org" }],
        [reopen, { target: "example.org" }],
        [estimate, { kind: "summary", target: "example.org" }],
        [exportRoute, { table: "archive", format: "csv", locale: "en" }],
        [archivePut, { interval: "off" }],
      ];
      for (const [handler, body] of bodies) {
        expect(
          await failure(() =>
            callEndpoint(handler, { params: { cuid: project.cuid }, body }),
          ),
        ).toMatchObject({ statusCode: 404 });
      }
      expect(
        await failure(() =>
          callEndpoint(archiveGet, { params: { cuid: project.cuid } }),
        ),
      ).toMatchObject({ statusCode: 404 });
      expect(fake.sent).toHaveLength(0);
    });
  });

  it("answers 400 for a body with an unknown key or the wrong shape", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      await mockSession(owner.id);
      const call = (handler: Handler, body: unknown) =>
        failure(() =>
          callEndpoint(handler, { params: { cuid: project.cuid }, body }),
        );
      expect(
        await call(summary, { target: "example.org", extra: 1 }),
      ).toMatchObject({ statusCode: 400 });
      expect(await call(summary, { scope: "domain" })).toMatchObject({
        statusCode: 400,
      });
      expect(
        await call(summary, { target: "example.org", maxCostUsd: "free" }),
      ).toMatchObject({ statusCode: 400 });
      expect(
        await call(history, { target: "example.org", includeSpam: true }),
      ).toMatchObject({ statusCode: 400 });
      expect(await call(estimate, { kind: "nonsense" })).toMatchObject({
        statusCode: 400,
      });
      expect(await call(archivePut, { interval: "hourly" })).toMatchObject({
        statusCode: 400,
      });
      // The archive has no target: one in the body is an unknown key.
      expect(
        await call(exportRoute, {
          table: "archive",
          target: "example.org",
          format: "csv",
          locale: "en",
        }),
      ).toMatchObject({ statusCode: 400 });
      expect(
        await call(exportRoute, {
          table: "figures",
          format: "csv",
          locale: "en",
        }),
      ).toMatchObject({ statusCode: 400 });
      expect(fake.sent).toHaveLength(0);
    });
  });

  it("answers 400 invalid_range for a day that does not exist", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      await mockSession(owner.id);
      expect(
        await failure(() =>
          callEndpoint(archiveGet, {
            params: { cuid: project.cuid },
            query: { from: "2026-02-31" },
          }),
        ),
      ).toMatchObject({ statusCode: 400, data: { code: "invalid_range" } });
    });
  });

  it("carries both 503 states as data.code and the scope refusal as 400", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed(false);
      await mockSession(owner.id);
      const params = { cuid: project.cuid };
      expect(
        await failure(() =>
          callEndpoint(summary, { params, body: { target: "example.org" } }),
        ),
      ).toMatchObject({
        statusCode: 503,
        data: { code: "backlinks_not_enabled" },
      });

      await updateInstanceSettings("admin-1", { "backlinks.enabled": true });
      fake.notActivated = true;
      expect(
        await failure(() =>
          callEndpoint(summary, { params, body: { target: "example.org" } }),
        ),
      ).toMatchObject({
        statusCode: 503,
        data: { code: "backlinks_not_activated" },
      });

      expect(
        await failure(() =>
          callEndpoint(summary, {
            params,
            body: { target: "example.org/blog/", scope: "folder" },
          }),
        ),
      ).toMatchObject({
        statusCode: 400,
        data: { code: "scope_not_supported" },
      });
    });
  });

  it("asks for the price before the archive is switched on, and answers confirm_required without it", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      await mockSession(owner.id);
      const params = { cuid: project.cuid };

      expect(
        await failure(() =>
          callEndpoint(archivePut, { params, body: { interval: "weekly" } }),
        ),
      ).toMatchObject({
        statusCode: 400,
        data: { code: "confirm_required" },
      });
      expect(fake.sent).toHaveLength(0);

      const priced = (await callEndpoint(estimate, {
        params,
        body: { kind: "archive", interval: "weekly" },
      })) as { maxUsd: number; monthly: { maxUsd: number } };
      expect(priced.monthly.maxUsd).toBeGreaterThan(0);

      const switched = (await callEndpoint(archivePut, {
        params,
        body: { interval: "weekly", maxCostUsd: priced.maxUsd },
      })) as { interval: string; seededMonths: number };
      expect(switched).toMatchObject({ interval: "weekly", seededMonths: 3 });

      const state = (await callEndpoint(archiveGet, { params })) as {
        interval: string;
        snapshots: unknown[];
      };
      expect(state.interval).toBe("weekly");
      expect(state.snapshots).toHaveLength(3);
    });
  });

  it("answers the figures and the monthly points, reopens them free and exports them", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      await mockSession(owner.id);
      const params = { cuid: project.cuid };
      const body = { target: "example.org", scope: "subdomains" };

      const figures = (await callEndpoint(summary, { params, body })) as {
        figures: { backlinks: number };
        searchCuid: string;
      };
      expect(figures.figures.backlinks).toBe(1200);
      await callEndpoint(history, { params, body: { target: "example.org" } });
      const sent = fake.sent.length;

      const reopened = (await callEndpoint(reopen, { params, body })) as {
        missing: unknown[];
        history: { points: unknown[] } | null;
      };
      expect(reopened.missing).toEqual([]);
      expect(reopened.history?.points).toHaveLength(3);

      const file = await callEndpointWithResponse(exportRoute, {
        params,
        body: { ...body, table: "history", format: "csv", locale: "en" },
      });
      expect(String(file.body)).toContain("2026-12");
      expect(file.headers["x-export-rows"]).toBe("3");
      expect(fake.sent).toHaveLength(sent);
    });
  });
});
