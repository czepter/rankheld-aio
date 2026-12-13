import { beforeAll, beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { dataforseoLocations } from "#server/db/schema.postgres";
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
vi.mock("#server/emails/send", () => ({ sendEmail: vi.fn(async () => undefined) }));

const DE = 2276;
const BASE = "#server/api/projects/[cuid]";

type Handler = Parameters<typeof callEndpoint>[0];
const handlers: Record<string, Handler> = {};

const ROUTES = {
  list: `${BASE}/saved-keywords/index.get`,
  save: `${BASE}/saved-keywords/index.post`,
  bulkTags: `${BASE}/saved-keywords/bulk-tags.post`,
  bulkDelete: `${BASE}/saved-keywords/bulk-delete.post`,
  preview: `${BASE}/saved-keywords/import/preview.post`,
  importRows: `${BASE}/saved-keywords/import.post`,
  exportRows: `${BASE}/saved-keywords/export.post`,
  tagList: `${BASE}/keyword-tags/index.get`,
  tagCreate: `${BASE}/keyword-tags/index.post`,
  tagPatch: `${BASE}/keyword-tags/[tagId].patch`,
  tagDelete: `${BASE}/keyword-tags/[tagId].delete`,
  estimate: `${BASE}/keyword-metrics/estimate.post`,
  refreshStart: `${BASE}/keyword-metrics/refresh.post`,
  refreshGet: `${BASE}/keyword-metrics/refresh.get`,
} as const;

beforeAll(async () => {
  for (const [name, path] of Object.entries(ROUTES)) {
    handlers[name] = ((await import(/* @vite-ignore */ path)) as { default: Handler }).default;
  }
});

beforeEach(() => {
  process.env.DATAFORSEO_LOGIN = "test-login";
  process.env.DATAFORSEO_PASSWORD = "test-password";
});

async function setup() {
  await db.insert(dataforseoLocations).values({
    locationCode: DE,
    locationName: "Germany",
    countryIsoCode: "DE",
    locationType: "Country",
    defaultLanguageCode: "de",
    labsLanguageCodes: ["de", "en"],
  });
  const owner = await makeUser();
  const project = await makeProject({ userId: owner.id });
  const stranger = await makeUser();
  return { owner, project, stranger };
}

const call = (name: keyof typeof ROUTES, cuid: string, options: Record<string, unknown> = {}) =>
  callEndpoint(handlers[name]!, { params: { cuid }, ...options });

/** Every route: 401 without a session, 404 for another user's project. */
const WITH_BODY: [keyof typeof ROUTES, Record<string, unknown>][] = [
  ["list", { method: "GET" }],
  ["save", { body: { items: [{ keyword: "x", locationCode: DE, languageCode: "de" }] } }],
  ["bulkTags", { body: { ids: [1], add: ["t"] } }],
  ["bulkDelete", { body: { ids: [1] } }],
  ["preview", { body: { text: "x" } }],
  ["importRows", { body: { text: "x" } }],
  ["exportRows", { body: { format: "csv", locale: "en" } }],
  ["tagList", { method: "GET" }],
  ["tagCreate", { body: { name: "t" } }],
  ["estimate", { body: { target: "saved", scope: "all" } }],
  ["refreshStart", { body: { target: "saved", scope: "all" } }],
  ["refreshGet", { method: "GET" }],
];

describeIntegration("saved keyword routes", () => {
  it("answers 401 without a session and 404 for a project of another user, on every route", async () => {
    await withCleanDb(async () => {
      const { project, stranger } = await setup();

      await mockSession(null);
      for (const [name, options] of WITH_BODY) {
        await expect(call(name, project.cuid, options), name).rejects.toMatchObject({
          statusCode: 401,
        });
      }
      await expect(
        call("tagPatch", project.cuid, { params: { cuid: project.cuid, tagId: "1" }, body: { name: "x" } }),
      ).rejects.toMatchObject({ statusCode: 401 });
      await expect(
        call("tagDelete", project.cuid, { params: { cuid: project.cuid, tagId: "1" }, method: "DELETE" }),
      ).rejects.toMatchObject({ statusCode: 401 });

      await mockSession(stranger.id);
      for (const [name, options] of WITH_BODY) {
        await expect(call(name, project.cuid, options), name).rejects.toMatchObject({
          statusCode: 404,
        });
      }
      await expect(
        call("tagPatch", project.cuid, { params: { cuid: project.cuid, tagId: "1" }, body: { name: "x" } }),
      ).rejects.toMatchObject({ statusCode: 404 });
      await expect(
        call("tagDelete", project.cuid, { params: { cuid: project.cuid, tagId: "1" }, method: "DELETE" }),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  it("answers 400 for invalid bodies and list parameters, never 500", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      await mockSession(owner.id);

      const badBodies: [keyof typeof ROUTES, unknown][] = [
        ["save", {}],
        ["save", { items: [{ keyword: "x", locationCode: DE }] }],
        ["save", { from: { kind: "domain", searchCuid: "a", seed: "b" }, keywords: ["x"] }],
        ["save", { items: [{ keyword: "x", locationCode: 1e15, languageCode: "de" }] }],
        ["bulkTags", { ids: [1.5] }],
        ["bulkTags", { ids: [1e15] }],
        ["bulkDelete", { ids: "1" }],
        ["preview", { text: 5 }],
        ["importRows", { text: "x", maxCostUsd: -1 }],
        ["exportRows", { format: "xls", locale: "en" }],
        ["tagCreate", { name: "" }],
        ["tagCreate", { name: "x", color: 9 }],
        ["estimate", { target: "everything", scope: "all" }],
        ["refreshStart", { target: "saved", scope: "all", ids: [-1] }],
      ];
      for (const [name, body] of badBodies) {
        await expect(call(name, project.cuid, { body }), `${name} ${JSON.stringify(body)}`).rejects.toMatchObject({
          statusCode: 400,
        });
      }

      const badQueries: Record<string, string>[] = [
        { sort: "popularity" },
        { pageSize: "75" },
        { page: "1e300" },
        { volumeMin: "1.5" },
        { volumeMax: "99999999999" },
        { q: "a\u0000b" },
        { tag: "99999999999" },
        { include: Array.from({ length: 21 }, (_, i) => `t${i}`).join(",") },
      ];
      for (const query of badQueries) {
        await expect(call("list", project.cuid, { query }), JSON.stringify(query)).rejects.toMatchObject({
          statusCode: 400,
        });
      }

      // Service rules answer 400 through the route too.
      await expect(
        call("importRows", project.cuid, {
          body: { text: Array.from({ length: 2001 }, (_, i) => `k${i}`).join("\n") },
        }),
      ).rejects.toMatchObject({ statusCode: 400, data: { code: "too_many_rows" } });
      await expect(
        call("tagPatch", project.cuid, { params: { cuid: project.cuid, tagId: "abc" }, body: {} }),
      ).rejects.toMatchObject({ statusCode: 400 });
      await expect(
        call("refreshStart", project.cuid, { body: { target: "saved", scope: "selection" } }),
      ).rejects.toMatchObject({ statusCode: 400, data: { code: "ids_required" } });
    });
  });

  it("walks the happy path of every route", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      await mockSession(owner.id);

      const saved = await call("save", project.cuid, {
        body: {
          items: [
            { keyword: "hotel jena", locationCode: DE, languageCode: "de" },
            { keyword: "cafe jena", locationCode: DE, languageCode: "de" },
          ],
          tags: ["city"],
        },
      });
      expect(saved).toEqual({ created: 2, updated: 0, withoutMetrics: 2 });

      const list = await call("list", project.cuid, { query: { sort: "keyword", pageSize: "50" } });
      expect(list).toMatchObject({ total: 2, page: 1, pageSize: 50, count: 2, limit: 25000 });
      const ids = (list as { items: { id: number }[] }).items.map((i) => i.id);

      const tagsBefore = (await call("tagList", project.cuid)) as { id: number; savedCount: number }[];
      expect(tagsBefore).toMatchObject([{ savedCount: 2, trackedCount: 0 }]);

      const created = await callEndpointWithResponse(handlers.tagCreate!, {
        params: { cuid: project.cuid },
        body: { name: "brand", color: 3 },
      });
      expect(created.statusCode).toBe(201);
      const brand = created.body as { id: number };
      await expect(
        call("tagPatch", project.cuid, {
          params: { cuid: project.cuid, tagId: String(brand.id) },
          method: "PATCH",
          body: { name: "brands" },
        }),
      ).resolves.toMatchObject({ name: "brands", color: 3 });

      await expect(
        call("bulkTags", project.cuid, { body: { ids, add: [brand.id], remove: ["city"] } }),
      ).resolves.toEqual({ affected: 2 });

      const preview = (await call("preview", project.cuid, {
        body: { text: "Keyword\nhotel jena\nnew one", tag: "wave" },
      })) as { counts: Record<string, number>; newSample: unknown[] };
      expect(preview.counts).toMatchObject({ new: 1, existing: 1 });
      expect(preview.newSample).toEqual([{ row: 2, keyword: "new one" }]);
      await expect(
        call("importRows", project.cuid, { body: { text: "new one", tag: "wave" } }),
      ).resolves.toMatchObject({ counts: { new: 1 }, refresh: null, refreshSkipped: null });

      const exported = await callEndpointWithResponse<string>(handlers.exportRows!, {
        params: { cuid: project.cuid },
        body: { format: "csv", locale: "en", query: { include: "jena" } },
      });
      expect(exported.headers["x-export-rows"]).toBe("2");
      expect(exported.headers["content-type"]).toContain("text/csv");
      expect(exported.body).toContain("hotel jena");

      const estimate = (await call("estimate", project.cuid, {
        body: { target: "saved", scope: "all" },
      })) as { keywords: number; batches: number };
      expect(estimate).toMatchObject({ keywords: 3, batches: 1 });

      const started = await callEndpointWithResponse<{ started: boolean }>(handlers.refreshStart!, {
        params: { cuid: project.cuid },
        body: { target: "saved", scope: "all" },
      });
      expect(started.statusCode).toBe(202);
      expect(started.body.started).toBe(true);
      await expect(
        call("refreshStart", project.cuid, { body: { target: "saved", scope: "all" } }),
      ).rejects.toMatchObject({ statusCode: 409, data: { code: "refresh_open" } });
      await expect(call("refreshGet", project.cuid)).resolves.toMatchObject({
        run: { status: "queued", total: 3 },
      });

      await expect(
        call("tagDelete", project.cuid, {
          params: { cuid: project.cuid, tagId: String(brand.id) },
          method: "DELETE",
        }),
      ).rejects.toMatchObject({ statusCode: 409, data: { code: "tag_in_use" } });
      await expect(
        call("tagDelete", project.cuid, {
          params: { cuid: project.cuid, tagId: String(brand.id) },
          method: "DELETE",
          query: { force: "1" },
        }),
      ).resolves.toMatchObject({ removedFrom: { saved: 2 } });

      await expect(call("bulkDelete", project.cuid, { body: { ids } })).resolves.toEqual({
        affected: 2,
      });
    });
  });
});
