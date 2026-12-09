// This test freezes server/api/projects/[cuid]/sitemaps.get.ts's current
// response contract exactly as it behaves today, bugs included. Sub-project
// 5 moves this endpoint's queries onto the service layer; this snapshot is
// the gate that move must reproduce byte-for-byte.
//
// Only the "there are recorded fetch events" branch is characterized here.
// The zero-fetch-events branch calls out to `detectSitemapUrls`/
// `inspectSitemapUrl`, which perform real HTTP requests against the
// project's rootUrl — unsuitable for this integration suite. That branch's
// code is moved verbatim (unchanged) by the rewire, so it carries no new
// risk; it is not independently pinned here.

import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  makeProject,
  makeSitemapFetchEvent,
  makeSitemapUrlMembershipEvent,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

describeIntegration("GET /api/projects/:cuid/sitemaps characterization", () => {
  let handler: typeof import("#server/api/projects/[cuid]/sitemaps.get").default;

  // Fixtures are dated July 2026; the endpoints window on the wall clock, so
  // without a frozen Date the contract silently changes as real time passes.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-07-15T12:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  beforeAll(async () => {
    handler = (await import("#server/api/projects/[cuid]/sitemaps.get"))
      .default;
  });

  it("matches the committed response contract", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "sitemaps-owner" });
      const project = await makeProject({
        userId: owner.id,
        cuid: "char-project-sitemaps",
        rootUrl: "https://sitemaps.example.com",
      });

      // Older fetch event for sitemap A — must be shadowed by the newer one.
      await makeSitemapFetchEvent({
        projectId: project.id,
        sitemapId: "https://sitemaps.example.com/sitemap-a.xml",
        capturedAt: new Date("2026-07-01T00:00:00.000Z"),
        fetchStatus: "ok",
        urlCount: 5,
      });
      await makeSitemapFetchEvent({
        projectId: project.id,
        sitemapId: "https://sitemaps.example.com/sitemap-a.xml",
        capturedAt: new Date("2026-07-10T00:00:00.000Z"),
        fetchStatus: "ok",
        urlCount: 10,
      });
      // Sitemap B: fetch itself errored.
      await makeSitemapFetchEvent({
        projectId: project.id,
        sitemapId: "https://sitemaps.example.com/sitemap-b.xml",
        capturedAt: new Date("2026-07-10T00:00:00.000Z"),
        fetchStatus: "error",
        urlCount: null,
      });

      // Sitemap A membership: 3 urls added, one later removed — net 2
      // indexed against 10 discovered => "warn".
      await makeSitemapUrlMembershipEvent({
        projectId: project.id,
        sitemapId: "https://sitemaps.example.com/sitemap-a.xml",
        pageUrl: "https://sitemaps.example.com/one",
        capturedAt: new Date("2026-07-02T00:00:00.000Z"),
        event: "added",
      });
      await makeSitemapUrlMembershipEvent({
        projectId: project.id,
        sitemapId: "https://sitemaps.example.com/sitemap-a.xml",
        pageUrl: "https://sitemaps.example.com/two",
        capturedAt: new Date("2026-07-02T00:00:00.000Z"),
        event: "added",
      });
      await makeSitemapUrlMembershipEvent({
        projectId: project.id,
        sitemapId: "https://sitemaps.example.com/sitemap-a.xml",
        pageUrl: "https://sitemaps.example.com/three",
        capturedAt: new Date("2026-07-02T00:00:00.000Z"),
        event: "added",
      });
      // "three" removed after the add above — later capturedAt wins.
      // RE-RECORDED: fixture now uses "removed" (past tense), matching the
      // fixed convention in report.ts (was "remove", a pre-existing bug —
      // nothing in production ever wrote that string, so the exclusion
      // this fixture exercises had never actually fired outside this test).
      await makeSitemapUrlMembershipEvent({
        projectId: project.id,
        sitemapId: "https://sitemaps.example.com/sitemap-a.xml",
        pageUrl: "https://sitemaps.example.com/three",
        capturedAt: new Date("2026-07-03T00:00:00.000Z"),
        event: "removed",
      });

      await mockSession(owner.id);
      const result = await callEndpoint<{
        sitemaps: Array<Record<string, unknown>>;
      }>(handler, { params: { cuid: project.cuid } });

      // Hand-check: sitemap-a discovered=10, indexed=2 (one, two — three
      // was removed) => "warn". sitemap-b: fetchStatus "error" => "error",
      // discovered=0, indexed=0. Sorted url-ascending.
      expect(result.sitemaps.map((s) => s.url)).toEqual([
        "https://sitemaps.example.com/sitemap-a.xml",
        "https://sitemaps.example.com/sitemap-b.xml",
      ]);
      expect(result.sitemaps[0]).toMatchObject({
        discovered: 10,
        indexed: 2,
        status: "warn",
        isIndex: false,
        sources: [{ kind: "path", ref: "/sitemap-a.xml" }],
        state: "active",
      });
      expect(result.sitemaps[1]).toMatchObject({
        discovered: 0,
        indexed: 0,
        status: "error",
      });

      expect(result).toMatchSnapshot();
    });
  });

  it("returns 404 for a project owned by a different user", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "sitemaps-owner-2" });
      const other = await makeUser({ id: "sitemaps-intruder" });
      const project = await makeProject({
        userId: owner.id,
        cuid: "char-project-sitemaps-guarded",
      });

      // Non-vacuous: dropping the ownership clause would resolve the
      // owner's project for this intruder session.
      await mockSession(other.id);

      await expect(
        callEndpoint(handler, { params: { cuid: project.cuid } }),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });
});
