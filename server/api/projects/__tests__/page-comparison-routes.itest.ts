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
import { makePageComparison, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { seedKeyword, serpItem } from "#server/test/page-comparison-seed";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

vi.mock("#server/workers/queues", () => ({
  queues: {
    pageComparison: {
      add: vi.fn(async () => undefined),
      getJob: vi.fn(async () => null),
    },
  },
}));

vi.mock("#server/infra/outbound/url-policy", async (importActual) => ({
  ...(await importActual<typeof import("#server/infra/outbound/url-policy")>()),
  checkUrl: async (url: string) => ({
    url: new URL(url),
    address: "93.184.216.34",
  }),
}));

const { queues } = await import("#server/workers/queues");
const { updateInstanceSettings } =
  await import("#server/services/settings/instance-settings");
const { PAGE_COMPARISON_DAILY_CAP } =
  await import("#server/services/page-comparison/limits");

type Handler =
  (typeof import("#server/api/projects/[cuid]/page-comparisons/[comparisonId].get"))["default"];

const fake = createFakeProvider();

const body = {
  ownUrl: "https://meine-seite.example/hochzeit/",
  rivalUrls: ["https://rivale-beispiel.de/a/", "https://zweite-beispiel.de/b/"],
};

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
  const seeded = await seedKeyword({
    items: [
      serpItem(2, "rivale-beispiel.de", "/a/"),
      serpItem(5, "meine-seite.example", "/hochzeit/"),
    ],
  });
  const stranger = await makeUser();
  return { ...seeded, stranger };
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

describeIntegration("page comparison endpoints", () => {
  let candidates: Handler;
  let create: Handler;
  let list: Handler;
  let get: Handler;
  let positions: Handler;
  let estimate: Handler;
  let backlinks: Handler;

  beforeAll(async () => {
    const route = "#server/api/projects/[cuid]";
    const kw = `${route}/tracked-keywords/[id]/page-comparisons`;
    candidates = (await import(`${kw}/candidates.get`)).default;
    create = (await import(`${kw}/index.post`)).default;
    list = (await import(`${kw}/index.get`)).default;
    get = (await import(`${route}/page-comparisons/[comparisonId].get`))
      .default;
    positions = (
      await import(`${route}/page-comparisons/[comparisonId]/positions.get`)
    ).default;
    estimate = (
      await import(
        `${route}/page-comparisons/[comparisonId]/backlinks/estimate.post`
      )
    ).default;
    backlinks = (
      await import(`${route}/page-comparisons/[comparisonId]/backlinks.post`)
    ).default;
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

  it("answers 401 without a session on every route", () =>
    withCleanDb(async () => {
      const { project, tracked } = await seed();
      await mockSession(null);
      const handlers = [
        candidates,
        create,
        list,
        get,
        positions,
        estimate,
        backlinks,
      ];
      for (const handler of handlers) {
        expect(
          await failure(() =>
            callEndpoint(handler, {
              params: {
                cuid: project.cuid,
                id: tracked.cuid,
                comparisonId: "x",
              },
              body,
            }),
          ),
        ).toMatchObject({ statusCode: 401 });
      }
    }));

  it("answers a stranger with 404 on every route", () =>
    withCleanDb(async () => {
      const { stranger, project, tracked } = await seed();
      const comparison = await makePageComparison({
        projectId: project.id,
        trackedKeywordId: tracked.id,
        status: "done",
      });
      await mockSession(stranger.id);
      const params = {
        cuid: project.cuid,
        id: tracked.cuid,
        comparisonId: comparison.cuid,
      };
      const calls: [Handler, unknown][] = [
        [candidates, undefined],
        [create, body],
        [list, undefined],
        [get, undefined],
        [positions, undefined],
        [estimate, {}],
        [backlinks, {}],
      ];
      for (const [handler, payload] of calls) {
        expect(
          await failure(() => callEndpoint(handler, { params, body: payload })),
        ).toMatchObject({ statusCode: 404 });
      }
      expect(fake.sent).toHaveLength(0);
    }));

  it("answers 400 for a bad body or query", () =>
    withCleanDb(async () => {
      const { user: owner, project, tracked } = await seed();
      const comparison = await makePageComparison({
        projectId: project.id,
        trackedKeywordId: tracked.id,
        status: "done",
      });
      await mockSession(owner.id);
      const params = {
        cuid: project.cuid,
        id: tracked.cuid,
        comparisonId: comparison.cuid,
      };
      const bad: [Handler, { body?: unknown; query?: unknown }][] = [
        [create, { body: { ...body, rivalUrls: [] } }],
        [create, { body: { ...body, extra: 1 } }],
        [create, { body: { ...body, ownUrl: "ftp://x.example/" } }],
        [list, { query: { limit: "0" } }],
        [get, { query: { terms: "some" } }],
        [estimate, { body: { slots: [3] } }],
        [backlinks, { body: { maxCostUsd: "free" } }],
        [backlinks, { body: { slots: [] } }],
      ];
      for (const [handler, input] of bad) {
        expect(
          await failure(() => callEndpoint(handler, { params, ...input })),
        ).toMatchObject({ statusCode: 400 });
      }
      expect(fake.sent).toHaveLength(0);
    }));

  it("creates with 202, shows running, refuses a second with 409 and lists it", () =>
    withCleanDb(async () => {
      const { user: owner, project, tracked } = await seed();
      await mockSession(owner.id);
      const params = { cuid: project.cuid, id: tracked.cuid };

      const created = await callEndpointWithResponse<{
        id: string;
        status: string;
      }>(create, { params, body });
      expect(created.statusCode).toBe(202);
      expect(created.body.status).toBe("running");

      const shown = await callEndpoint<{ id: string; status: string }>(get, {
        params: { cuid: project.cuid, comparisonId: created.body.id },
      });
      expect(shown).toMatchObject({ id: created.body.id, status: "running" });

      vi.mocked(queues.pageComparison.getJob).mockResolvedValueOnce({
        getState: async () => "waiting",
      } as never);
      expect(
        await failure(() => callEndpoint(create, { params, body })),
      ).toMatchObject({
        statusCode: 409,
        data: { code: "comparison_running", comparisonId: created.body.id },
      });

      const listed = await callEndpoint<{
        items: { id: string }[];
        nextBefore: string | null;
      }>(list, { params });
      expect(listed.items.map((i) => i.id)).toEqual([created.body.id]);
      expect(listed.nextBefore).toBeNull();

      const found = await callEndpoint<{
        own: { options: unknown[] };
        serp: unknown[];
      }>(candidates, {
        params,
      });
      expect(found.own.options.length).toBeGreaterThan(0);
      expect(found.serp.length).toBeGreaterThan(0);

      const history = await callEndpoint<object>(positions, {
        params: { cuid: project.cuid, comparisonId: created.body.id },
      });
      expect(history).toBeTruthy();
    }));

  it("keeps the code of a 503 when the queue is unavailable", () =>
    withCleanDb(async () => {
      const { user: owner, project, tracked } = await seed();
      await mockSession(owner.id);
      vi.mocked(queues.pageComparison.add).mockRejectedValueOnce(
        new Error("redis down"),
      );

      expect(
        await failure(() =>
          callEndpoint(create, {
            params: { cuid: project.cuid, id: tracked.cuid },
            body,
          }),
        ),
      ).toMatchObject({
        statusCode: 503,
        data: { code: "queue_unavailable" },
      });
    }));

  it("answers 429 once the daily cap is used up", () =>
    withCleanDb(async () => {
      const { user: owner, project, tracked } = await seed();
      await mockSession(owner.id);
      for (let i = 0; i < PAGE_COMPARISON_DAILY_CAP; i += 1) {
        await makePageComparison({
          projectId: project.id,
          trackedKeywordId: tracked.id,
          status: "done",
          createdAt: new Date(),
        });
      }
      expect(
        await failure(() =>
          callEndpoint(create, {
            params: { cuid: project.cuid, id: tracked.cuid },
            body,
          }),
        ),
      ).toMatchObject({
        statusCode: 429,
        data: { code: "daily_cap_reached", cap: PAGE_COMPARISON_DAILY_CAP },
      });
    }));

  it("estimates and runs the backlinks of a comparison through the provider", () =>
    withCleanDb(async () => {
      const { user: owner, project, tracked } = await seed();
      await mockSession(owner.id);
      const comparison = await makePageComparison({
        projectId: project.id,
        trackedKeywordId: tracked.id,
        status: "done",
        pages: [
          { slot: 0, url: body.ownUrl },
          { slot: 1, url: body.rivalUrls[0]! },
        ],
      });
      const params = { cuid: project.cuid, comparisonId: comparison.cuid };

      const price = await callEndpoint<{ units: number; maxUsd: number }>(
        estimate,
        { params, body: {} },
      );
      expect(price.units).toBe(2);
      expect(fake.sent).toHaveLength(0);

      expect(
        await failure(() =>
          callEndpoint(backlinks, { params, body: { refresh: true } }),
        ),
      ).toMatchObject({ statusCode: 400, data: { code: "confirm_required" } });
      expect(fake.sent).toHaveLength(0);

      const run = await callEndpoint<{
        pages: { slot: number; backlinks: { backlinks: number } | null }[];
        costUsd: number;
      }>(backlinks, { params, body: { maxCostUsd: price.maxUsd } });
      expect(fake.sent).toHaveLength(2);
      expect(run.pages.map((p) => p.backlinks?.backlinks)).toEqual([
        1200, 1200,
      ]);

      const shown = await callEndpoint<{
        pages: { backlinks: { readCount: number } | null }[];
      }>(get, { params });
      expect(shown.pages.map((p) => p.backlinks?.readCount)).toEqual([1, 1]);
    }));
});
