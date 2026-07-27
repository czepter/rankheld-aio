// Converted from a unit test that mocked #server/db, #server/db/schema.postgres
// and drizzle-orm with a hand-rolled query stub shaped for the OLD
// (pre-service-layer) query sequence. The sub-project 2 extraction moved
// server/api/projects/[cuid]/pages/[slug].get.ts's logic into
// server/services/performance/page-detail.ts and
// server/repositories/page.repo.ts, which issue a different (but
// behaviorally equivalent — see the eight characterization snapshots)
// sequence of queries. The mock's query builder only resolves when
// `.execute()` is called explicitly; the repository layer relies on Drizzle
// query builders being directly awaitable (thenable) the way real Drizzle
// query objects are, so every repo call the mock couldn't fulfil silently
// returned no rows and the project lookup 404'd. Rather than re-shape the
// mock to match the new query sequence (re-coupling this test to an
// implementation detail that will change again at the next refactor), this
// now runs the real handler against the test database.
import { beforeAll, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  makePage,
  makePageStateEvent,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

describeIntegration("GET /api/projects/:cuid/pages/:slug status events", () => {
  let handler: typeof import("#server/api/projects/[cuid]/pages/[slug].get").default;

  beforeAll(async () => {
    handler = (await import("#server/api/projects/[cuid]/pages/[slug].get"))
      .default;
  });

  it("keeps redirect status history scoped to the canonical page detail", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "page-status-owner" });
      const project = await makeProject({
        userId: owner.id,
        cuid: "char-project-page-status-events",
        rootUrl: "https://50mm-freunde.de",
      });

      const canonicalUrl =
        "https://50mm-freunde.de/story/hochzeit-rittergut-positz-jenny-kevin/";

      // The canonical page — inserted first so it wins the equivalence
      // tie-break in resolveCanonicalProjectPageIdentity when both
      // candidate URLs are otherwise equally "clean".
      const canonicalPage = await makePage({
        projectId: project.id,
        cuid: "story-cuid",
        url: canonicalUrl,
        canonicalUrl,
        statusCode: 200,
        firstSeenDate: "2026-06-11",
      });

      // An old-slug page that redirects to the same canonical URL — a
      // different `pages` row, sharing no pageId with the canonical page,
      // linked only via canonicalUrl.
      const oldSlugPage = await makePage({
        projectId: project.id,
        cuid: "old-slug-cuid",
        url: "https://50mm-freunde.de/bayrische-jagdhuettenhochzeit-in-thueringen/",
        canonicalUrl,
        statusCode: 301,
        firstSeenDate: "2026-06-11",
      });

      // The old-slug page's own status event is the more recent of the two
      // — if the endpoint scoped history by canonicalUrl/equivalence
      // instead of the exact pageId, this event would leak into the
      // canonical page's history and sort ahead of its own.
      await makePageStateEvent({
        pageId: oldSlugPage.id,
        projectId: project.id,
        capturedAt: new Date("2026-06-30T03:00:00.000Z"),
        statusCode: 301,
        finalUrl: canonicalUrl,
        canonicalUrl,
      });
      await makePageStateEvent({
        pageId: canonicalPage.id,
        projectId: project.id,
        capturedAt: new Date("2026-06-30T02:00:00.000Z"),
        statusCode: 200,
        finalUrl: canonicalUrl,
        canonicalUrl,
      });

      await mockSession(owner.id);
      const result = await callEndpoint<{
        page: {
          id: string;
          url: string;
          statusCode: number | null;
          finalUrl: string | null;
          redirectChain: string[];
          statusHistory: Array<Record<string, unknown>>;
        };
        [key: string]: unknown;
      }>(handler, {
        params: { cuid: project.cuid, slug: canonicalPage.cuid },
      });

      expect(result.page).toMatchObject({
        id: "story-cuid",
        url: canonicalUrl,
        statusCode: 200,
        finalUrl: canonicalUrl,
        redirectChain: [],
      });
      expect(result.page.statusHistory).toHaveLength(1);
      expect(result.page.statusHistory[0]).toMatchObject({
        statusCode: 200,
        finalUrl: canonicalUrl,
      });
    });
  });
});
