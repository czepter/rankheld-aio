import { readFileSync } from "node:fs";

import { sql } from "drizzle-orm";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { getRedis } from "#server/infra/redis";
import { ServiceError } from "#server/services/errors";
import { revokeShareLink } from "#server/services/share/links";
import { buildOnpageView } from "#server/services/share/onpage-view";
import { buildOverviewView } from "#server/services/share/overview-view";
import {
  findShareLink,
  getSharePayload,
  shareCacheKey,
} from "#server/services/share/resolve";
import { buildSearchPerformanceView } from "#server/services/share/search-performance-view";
import { newShareToken } from "#server/services/share/token";
import {
  callEndpoint,
  callEndpointWithResponse,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  makeProject,
  makeProjectShareLink,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { SHARE_AREAS } from "~~/shared/types/share";

import type { ShareLink } from "~~/shared/types/share";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));
vi.mock("#server/services/share/search-performance-view", () => ({
  buildSearchPerformanceView: vi.fn(),
}));
vi.mock("#server/services/share/overview-view", () => ({
  buildOverviewView: vi.fn(),
}));
vi.mock("#server/services/share/onpage-view", () => ({
  buildOnpageView: vi.fn(),
}));

type Handler = Parameters<typeof callEndpoint>[0];
let route: Handler;
let list: Handler;
let create: Handler;

beforeAll(async () => {
  route = (await import("../[token].get")).default;
  list = (await import("../../projects/[cuid]/share-links/index.get")).default;
  create = (await import("../../projects/[cuid]/share-links/index.post"))
    .default;
});

const builders = [
  buildSearchPerformanceView,
  buildOverviewView,
  buildOnpageView,
];

beforeEach(async () => {
  await getRedis().flushdb();
  for (const [index, builder] of builders.entries()) {
    vi.mocked(builder)
      .mockReset()
      .mockResolvedValue({
        updatedAt: null,
        data: { built: SHARE_AREAS[index] } as never,
      });
  }
});

const get = (token: string, area?: string) =>
  callEndpointWithResponse<{ view: string; data: Record<string, unknown> }>(
    route,
    {
      method: "GET",
      params: { token },
      ...(area === undefined ? {} : { query: { area } }),
    },
  );

const params = { cuid: "sp-project" };
const body = {
  view: "project",
  periodDays: 28,
  expiresInDays: 30,
  locale: "de",
};

async function setup() {
  const owner = (await makeUser({ id: "sp-owner" })).id;
  const project = await makeProject({ userId: owner, cuid: "sp-project" });
  await mockSession(owner);
  const link = async (
    input: Partial<Parameters<typeof makeProjectShareLink>[0]> = {},
  ) => {
    const { token, sha256 } = newShareToken();
    const row = await makeProjectShareLink({
      projectId: project.id,
      tokenSha256: sha256,
      view: "project",
      ...input,
    });
    return { token, row };
  };
  return { owner, project, link };
}

describeIntegration("project share links", () => {
  it("stores the areas in tab order and lists them", async () => {
    await withCleanDb(async () => {
      await setup();
      const created = await callEndpoint<{ url: string; link: ShareLink }>(
        create,
        {
          method: "POST",
          params,
          body: { ...body, areas: ["onpage", "search_performance"] },
        },
      );
      expect(created.link).toMatchObject({
        view: "project",
        areas: ["search_performance", "onpage"],
        targetId: null,
        targetLabel: null,
      });
      await callEndpoint(create, {
        method: "POST",
        params,
        body: { ...body, view: "serp_overview" },
      });
      const listed = await callEndpoint<{ links: ShareLink[] }>(list, {
        method: "GET",
        params,
      });
      expect(listed.links.map((entry) => entry.areas)).toEqual(
        expect.arrayContaining([["search_performance", "onpage"], null]),
      );

      const token = created.url.split("/s/")[1]!;
      expect((await get(token)).body.data).toMatchObject({
        areas: ["search_performance", "onpage"],
        area: "search_performance",
      });
    });
  });

  it.each([
    body,
    { ...body, areas: [] },
    { ...body, areas: ["onpage", "onpage"] },
    { ...body, areas: ["backlinks"] },
    { ...body, areas: ["onpage"], targetId: "x" },
    { ...body, view: "serp_overview", areas: ["onpage"] },
    { ...body, view: "serp_overview", areas: [] },
  ])("refuses the body %j", async (invalid) => {
    await withCleanDb(async () => {
      await setup();
      await expect(
        callEndpoint(create, { method: "POST", params, body: invalid }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });
  });

  it("keeps areas and view in step in the table", async () => {
    await withCleanDb(async () => {
      const w = await setup();
      for (const input of [
        { areas: null },
        { areas: [] },
        { areas: ["backlinks"] as never },
        { areas: [null] as never },
        { view: "serp_overview" as const, areas: ["onpage" as const] },
      ]) {
        await expect(w.link(input)).rejects.toThrow();
      }
      await expect(w.link()).resolves.toBeDefined();
    });
  });

  it("can run the migration again over existing links", async () => {
    await withCleanDb(async () => {
      const w = await setup();
      await w.link();
      await w.link({ view: "serp_overview" });
      const migration = readFileSync(
        "server/db/migrations/postgres/0109_project_share_link_areas.sql",
        "utf8",
      );
      for (const statement of migration.split("--> statement-breakpoint")) {
        await db.execute(sql.raw(statement));
      }
      await expect(w.link({ areas: [] })).rejects.toThrow();
    });
  });

  it("never builds an area that is not shared and answers the first shared one", async () => {
    await withCleanDb(async () => {
      const w = await setup();
      const { token } = await w.link({ areas: ["serp_tracking", "onpage"] });
      for (const asked of [
        undefined,
        "search_performance",
        "nonsense",
        "serp_tracking",
      ]) {
        const result = await get(token, asked);
        expect(result.statusCode).toBe(200);
        expect(result.body.data).toEqual({
          areas: ["serp_tracking", "onpage"],
          area: "serp_tracking",
          serp: { built: "serp_tracking" },
        });
      }
      expect((await get(token, "onpage")).body.data).toEqual({
        areas: ["serp_tracking", "onpage"],
        area: "onpage",
        onpage: { built: "onpage" },
      });
      expect(buildSearchPerformanceView).not.toHaveBeenCalled();
    });
  });

  it("caches and builds per area, and revoke ends them all", async () => {
    await withCleanDb(async () => {
      const w = await setup();
      const { token, row } = await w.link();
      for (const area of SHARE_AREAS) {
        expect((await get(token, area)).body.data.area).toBe(area);
        expect((await get(token, area)).body.data.area).toBe(area);
        expect(
          await getRedis().exists(shareCacheKey(row.cuid, area)),
        ).toBeTruthy();
      }
      for (const builder of builders) expect(builder).toHaveBeenCalledTimes(1);

      await revokeShareLink(w.owner, "sp-project", row.cuid);
      for (const area of SHARE_AREAS) {
        expect((await get(token, area)).statusCode).toBe(404);
      }
    });
  });

  it("does not share a running build between areas", async () => {
    await withCleanDb(async () => {
      const w = await setup();
      const { token } = await w.link();
      const resolved = (await findShareLink(token))!;
      const cache = {
        get: () => Promise.resolve(null),
        set: () => Promise.resolve(),
      };
      const payloads = await Promise.all(
        ["search_performance", "onpage", "onpage"].map((area) =>
          getSharePayload(resolved, { cache, area }),
        ),
      );
      expect(payloads.map((p) => p?.view === "project" && p.data.area)).toEqual(
        ["search_performance", "onpage", "onpage"],
      );
      expect(buildSearchPerformanceView).toHaveBeenCalledTimes(1);
      expect(buildOnpageView).toHaveBeenCalledTimes(1);
    });
  });

  it("keeps the tabs when an area fails to build, and caches nothing", async () => {
    await withCleanDb(async () => {
      const w = await setup();
      const { token, row } = await w.link({
        areas: ["onpage", "serp_tracking"],
      });
      for (const [failure, status] of [
        [new Error("secret boom"), 500],
        [new ServiceError(503, "secret upstream"), 503],
      ] as const) {
        vi.mocked(buildOnpageView).mockRejectedValueOnce(failure);
        const error = (await get(token, "onpage").catch((e: unknown) => e)) as {
          statusCode: number;
          message: string;
          data: unknown;
        };
        expect(error.statusCode).toBe(status);
        expect(error.data).toEqual({
          areas: ["serp_tracking", "onpage"],
          area: "onpage",
          projectDomain: "example.com",
        });
        expect(error.message).not.toContain("secret");
        expect(await getRedis().exists(shareCacheKey(row.cuid, "onpage"))).toBe(
          0,
        );
      }
      expect((await get(token, "onpage")).statusCode).toBe(200);
      expect(buildOnpageView).toHaveBeenCalledTimes(3);
    });
  });

  it("sends no data when a single page link fails to build", async () => {
    await withCleanDb(async () => {
      const w = await setup();
      const { token } = await w.link({ view: "serp_overview" });
      vi.mocked(buildOverviewView).mockRejectedValueOnce(new Error("boom"));
      const error = (await get(token).catch((e: unknown) => e)) as {
        statusCode: number;
        data: unknown;
      };
      expect(error.statusCode).toBe(500);
      expect(error.data).toBeUndefined();
    });
  });

  it("answers the first shared area for a repeated area parameter", async () => {
    await withCleanDb(async () => {
      const w = await setup();
      const { token } = await w.link();
      const result = await callEndpointWithResponse<{
        data: { area: string };
      }>(route, {
        method: "GET",
        params: { token },
        query: [
          ["area", "onpage"],
          ["area", "serp_tracking"],
        ] as unknown as Record<string, string>,
      });
      expect(result.statusCode).toBe(200);
      expect(result.body.data.area).toBe("search_performance");
      expect(buildOnpageView).not.toHaveBeenCalled();
    });
  });

  it("ignores the area for a single page link", async () => {
    await withCleanDb(async () => {
      const w = await setup();
      const { token, row } = await w.link({ view: "serp_overview" });
      const result = await get(token, "onpage");
      expect(result.body).toMatchObject({
        view: "serp_overview",
        data: { built: "serp_tracking" },
      });
      expect(await getRedis().exists(shareCacheKey(row.cuid))).toBe(1);
      expect(buildOnpageView).not.toHaveBeenCalled();
    });
  });
});
