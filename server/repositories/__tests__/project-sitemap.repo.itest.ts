import { afterEach, beforeEach, expect, it, vi } from "vitest";

import * as pageRepo from "#server/repositories/page.repo";
import * as repo from "#server/repositories/project-sitemap.repo";
import {
  FIXED_NOW,
  makeProject,
  makeSitemapUrlMembershipEvent,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const A = "https://example.com/sitemap.xml";
const C = "https://example.com/extra.xml";

// The membership lookup windows on the wall clock.
beforeEach(() => {
  vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

describeIntegration("project-sitemap.repo", () => {
  it("keeps a decision per project and url, and a hand-added sitemap comes back when added again", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });

      await repo.upsertManual(project.id, C);
      await repo.setState(project.id, C, "removed");
      expect((await repo.findByProjectId(project.id))[0]).toMatchObject({
        url: C,
        origin: "manual",
        state: "removed",
      });

      await repo.upsertManual(project.id, C);
      expect(await repo.findByProjectId(project.id)).toHaveLength(1);
      expect((await repo.findByProjectId(project.id))[0]).toMatchObject({
        origin: "manual",
        state: "active",
      });
    });
  });

  it("forgets a detected sitemap once it is active again, and keeps a manual one", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });

      await repo.setState(project.id, A, "ignored");
      await repo.setState(project.id, A, "active");
      await repo.upsertManual(project.id, C);
      await repo.setState(project.id, C, "ignored");
      await repo.setState(project.id, C, "active");

      expect(
        (await repo.findByProjectId(project.id)).map((r) => r.url),
      ).toEqual([C]);
    });
  });

  it("stops counting an ignored sitemap's pages as covered", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const page = "https://example.com/page";

      await makeSitemapUrlMembershipEvent({
        projectId: project.id,
        sitemapId: A,
        pageUrl: page,
      });
      expect(
        await pageRepo.findLiveSitemapMembershipUrlSet(project.id, [page]),
      ).toEqual(new Set([page]));

      await repo.setState(project.id, A, "ignored");
      expect(
        await pageRepo.findLiveSitemapMembershipUrlSet(project.id, [page]),
      ).toEqual(new Set());
      expect(
        await pageRepo.findLatestSitemapMembership(project.id, [page]),
      ).toBeUndefined();

      await repo.setState(project.id, A, "active");
      expect(
        await pageRepo.findLiveSitemapMembershipUrlSet(project.id, [page]),
      ).toEqual(new Set([page]));
    });
  });
});
