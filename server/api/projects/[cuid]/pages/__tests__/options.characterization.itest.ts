// This test freezes server/api/projects/[cuid]/pages/options.get.ts's current
// response contract exactly as it behaves today, bugs included. Sub-project 4
// moves this endpoint's queries onto the service layer; this snapshot is the
// gate that move must reproduce byte-for-byte.

import { beforeAll, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import { makePage, makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

describeIntegration(
  "GET /api/projects/:cuid/pages/options characterization",
  () => {
    let handler: typeof import("#server/api/projects/[cuid]/pages/options.get").default;

    beforeAll(async () => {
      handler = (await import("#server/api/projects/[cuid]/pages/options.get"))
        .default;
    });

    it("matches the committed response contract", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "options-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-options",
          rootUrl: "https://options.example.com",
        });

        // Seeded out of alphabetical order — the endpoint orders by url asc,
        // so the response order must not match insertion order. All three
        // are confirmed-live (statusCode 200) — RE-RECORDED: the endpoint
        // now excludes non-"existing" pages (see `classifyProjectPageLifecycle`),
        // so these fixtures must be confirmed live to keep appearing here.
        const zeta = await makePage({
          projectId: project.id,
          url: "https://options.example.com/zeta",
          title: "Zeta",
          statusCode: 200,
        });
        const alpha = await makePage({
          projectId: project.id,
          url: "https://options.example.com/alpha",
          title: "Alpha",
          statusCode: 200,
        });
        const mid = await makePage({
          projectId: project.id,
          url: "https://options.example.com/mid",
          title: "Mid",
          statusCode: 200,
        });
        // A 404'd page with no sitemap membership must not appear as a
        // pickable target — it's "virtual", not "existing".
        await makePage({
          projectId: project.id,
          url: "https://options.example.com/gone",
          title: "Gone",
          statusCode: 404,
        });
        // An unlisted redirect is "redirected": it works, but it is not a
        // page to target, so pickers leave it out too.
        await makePage({
          projectId: project.id,
          url: "https://options.example.com/moved",
          title: "Moved",
          statusCode: 301,
        });
        // A never-crawled page (statusCode null, no sitemap membership) is
        // "pending" — also excluded from pickers.
        await makePage({
          projectId: project.id,
          url: "https://options.example.com/pending",
          title: "Pending",
        });

        // A page on a different project must never leak into this list.
        const otherOwner = await makeUser({ id: "options-other-owner" });
        const otherProject = await makeProject({
          userId: otherOwner.id,
          cuid: "char-project-options-other-tenant",
        });
        await makePage({
          projectId: otherProject.id,
          url: "https://options.example.com/leak-check",
          title: "Should Not Appear",
        });

        await mockSession(owner.id);
        const result = await callEndpoint<{
          pages: Array<{ id: string; url: string }>;
        }>(handler, { params: { cuid: project.cuid } });

        // Hand-check: alphabetical order by url is alpha, mid, zeta.
        expect(result.pages.map((p) => p.id)).toEqual([
          alpha.cuid,
          mid.cuid,
          zeta.cuid,
        ]);

        expect(result).toMatchSnapshot();
      });
    });

    it("returns 404 for a project owned by a different user", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "options-owner-2" });
        const other = await makeUser({ id: "options-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-options-guarded",
        });

        // Non-vacuous: dropping the `eq(projects.userId, session.user.id)`
        // clause would resolve the owner's project for this intruder session.
        await mockSession(other.id);

        await expect(
          callEndpoint(handler, { params: { cuid: project.cuid } }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });
  },
);
