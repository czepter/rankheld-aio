import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

import { getRedis } from "#server/infra/redis";
import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  FIXED_NOW,
  makeGscProperty,
  makePage,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const inspectUrl = vi.hoisted(() => vi.fn());

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

// No call to Google: the client is a fake, the error class is the real one.
vi.mock("#server/services/gsc/search-console-api", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("#server/services/gsc/search-console-api")
  >()),
  createSearchConsoleClient: async () => ({
    inspectUrl,
    listSitemaps: vi.fn(),
  }),
}));

installNitroGlobals();

beforeEach(async () => {
  vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });
  const redis = getRedis();
  const keys = await redis.keys("gsc:rate-limit:inspect:*");
  if (keys.length > 0) await redis.del(...keys);
  inspectUrl.mockReset();
  inspectUrl.mockResolvedValue({
    verdict: "PASS",
    coverageState: "Submitted and indexed",
    indexingState: "INDEXING_ALLOWED",
    robotsTxtState: "ALLOWED",
    pageFetchState: "SUCCESSFUL",
    googleCanonical: null,
    userCanonical: null,
    lastCrawlTime: null,
    crawledAs: "MOBILE",
    richResultsVerdict: null,
    richResultIssues: null,
    referringSitemaps: [],
    referringUrls: [],
    mobileUsability: null,
    inspectionLink: null,
    raw: null,
  });
});
afterEach(() => {
  vi.useRealTimers();
});

async function world() {
  const owner = await makeUser({ id: "inspect-owner" });
  const stranger = await makeUser({ id: "inspect-stranger" });
  const project = await makeProject({ userId: owner.id });
  await makeGscProperty({ projectId: project.id, userId: owner.id });
  const page = await makePage({
    projectId: project.id,
    url: "https://example.com/a",
    statusCode: 200,
  });
  return { owner, stranger, project, page };
}

describeIntegration("url inspection endpoints", () => {
  let post: typeof import("#server/api/projects/[cuid]/url-inspections.post").default;
  let get: typeof import("#server/api/projects/[cuid]/url-inspections.get").default;
  let quota: typeof import("#server/api/projects/[cuid]/url-inspections/quota.get").default;
  let settings: typeof import("#server/api/projects/[cuid]/url-inspections/settings.patch").default;

  beforeAll(async () => {
    post = (await import("#server/api/projects/[cuid]/url-inspections.post"))
      .default;
    get = (await import("#server/api/projects/[cuid]/url-inspections.get"))
      .default;
    quota = (
      await import("#server/api/projects/[cuid]/url-inspections/quota.get")
    ).default;
    settings = (
      await import("#server/api/projects/[cuid]/url-inspections/settings.patch")
    ).default;
  });

  it("inspects, stores, and returns the history and the quota", async () => {
    await withCleanDb(async () => {
      const { owner, project, page } = await world();
      await mockSession(owner.id);

      const posted = await callEndpoint<{
        results: Array<{ status: string }>;
      }>(post, {
        params: { cuid: project.cuid },
        body: { pageIds: [page.cuid] },
      });
      expect(posted.results).toMatchObject([{ status: "ok" }]);

      const history = await callEndpoint<{
        items: Array<{ source: string; verdict: string }>;
      }>(get, {
        params: { cuid: project.cuid },
        query: { pageId: page.cuid, limit: "5" },
      });
      expect(history.items).toMatchObject([
        { source: "user", verdict: "PASS" },
      ]);

      expect(
        await callEndpoint(quota, { params: { cuid: project.cuid } }),
      ).toMatchObject({
        dayRemaining: 1999,
        dayLimit: 2000,
        minuteLimit: 600,
        recheckEnabled: true,
      });
    });
  });

  it("answers 400 for an empty call, 11 targets and a bad limit", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await world();
      await mockSession(owner.id);
      const params = { cuid: project.cuid };

      await expect(
        callEndpoint(post, { params, body: {} }),
      ).rejects.toMatchObject({ statusCode: 400 });
      await expect(
        callEndpoint(post, {
          params,
          body: {
            urls: Array.from(
              { length: 11 },
              (_, i) => `https://example.com/${i}`,
            ),
          },
        }),
      ).rejects.toMatchObject({ statusCode: 400 });
      await expect(
        callEndpoint(post, {
          params,
          body: { urls: ["https://example.com/a"], extra: true },
        }),
      ).rejects.toMatchObject({ statusCode: 400 });
      await expect(
        callEndpoint(get, { params, query: { limit: "101" } }),
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(inspectUrl).not.toHaveBeenCalled();
    });
  });

  it("answers 401 without a session and 404 for another user's project or page", async () => {
    await withCleanDb(async () => {
      const { stranger, project, page } = await world();
      const params = { cuid: project.cuid };

      await mockSession(null);
      await expect(
        callEndpoint(post, { params, body: { pageIds: [page.cuid] } }),
      ).rejects.toMatchObject({ statusCode: 401 });

      await mockSession(stranger.id);
      for (const call of [
        () => callEndpoint(post, { params, body: { pageIds: [page.cuid] } }),
        () => callEndpoint(get, { params }),
        () => callEndpoint(quota, { params }),
        () => callEndpoint(settings, { params, body: { recheck: false } }),
      ]) {
        await expect(call()).rejects.toMatchObject({ statusCode: 404 });
      }
      expect(inspectUrl).not.toHaveBeenCalled();
    });
  });

  it("answers 404 for a page id of another project of the same user", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await world();
      const second = await makeProject({ userId: owner.id });
      const foreign = await makePage({
        projectId: second.id,
        url: "https://example.com/other",
      });
      await mockSession(owner.id);
      await expect(
        callEndpoint(post, {
          params: { cuid: project.cuid },
          body: { pageIds: [foreign.cuid] },
        }),
      ).rejects.toMatchObject({ statusCode: 404 });
      await expect(
        callEndpoint(get, {
          params: { cuid: project.cuid },
          query: { pageId: foreign.cuid },
        }),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  it("switches the nightly re-inspection off and reports it with the quota", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await world();
      await mockSession(owner.id);
      const params = { cuid: project.cuid };

      expect(
        await callEndpoint(settings, { params, body: { recheck: false } }),
      ).toEqual({ recheckEnabled: false });
      expect(await callEndpoint(quota, { params })).toMatchObject({
        recheckEnabled: false,
      });
      await expect(
        callEndpoint(settings, { params, body: { recheck: "no" } }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });
  });

  it("answers 409 for a project without a Search Console connection", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "inspect-owner-2" });
      const project = await makeProject({ userId: owner.id });
      const page = await makePage({
        projectId: project.id,
        url: "https://example.com/a",
      });
      await mockSession(owner.id);
      await expect(
        callEndpoint(post, {
          params: { cuid: project.cuid },
          body: { pageIds: [page.cuid] },
        }),
      ).rejects.toMatchObject({
        statusCode: 409,
        data: { code: "gsc_not_connected" },
      });
      await expect(
        callEndpoint(quota, { params: { cuid: project.cuid } }),
      ).rejects.toMatchObject({ statusCode: 409 });
    });
  });
});
