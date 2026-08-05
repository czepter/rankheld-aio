import { expect, it } from "vitest";

import * as repo from "#server/repositories/page.repo";
import {
  makePage,
  makeProject,
  makeSitemapUrlMembershipEvent,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

function daysAgo(days: number): Date {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() - days);
  return date;
}

describeIntegration("page.repo", () => {
  it("findByProjectAndIdentifiers returns [] without querying when both pageIds and pageUrls are empty", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });

      await makePage({
        projectId: project.id,
        url: "https://example.com/should-not-be-returned",
      });

      const rows = await repo.findByProjectAndIdentifiers(project.id, [], []);

      expect(rows).toEqual([]);
    });
  });

  it("findByProjectAndIdentifiers returns only pages matching the given ids or urls", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });

      const byId = await makePage({
        projectId: project.id,
        url: "https://example.com/matched-by-id",
      });
      const byUrl = await makePage({
        projectId: project.id,
        url: "https://example.com/matched-by-url",
      });
      await makePage({
        projectId: project.id,
        url: "https://example.com/unmatched",
      });

      const rows = await repo.findByProjectAndIdentifiers(
        project.id,
        [byId.id],
        ["https://example.com/matched-by-url"],
      );

      expect(rows.map((r) => r.url).sort()).toEqual(
        [byId.url, byUrl.url].sort(),
      );
    });
  });

  it("findByProjectAndIdentifiers excludes another project's rows", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const projectA = await makeProject({ userId: user.id, cuid: "proj-a" });
      const projectB = await makeProject({ userId: user.id, cuid: "proj-b" });

      const pageA = await makePage({
        projectId: projectA.id,
        url: "https://example.com/mine",
      });
      const pageB = await makePage({
        projectId: projectB.id,
        url: "https://example.com/mine",
      });

      const rows = await repo.findByProjectAndIdentifiers(
        projectA.id,
        [pageA.id, pageB.id],
        [],
      );

      expect(rows.map((r) => r.id)).toEqual([pageA.id]);
    });
  });

  it("findLatestSitemapMembership resolves absent once a later \"removed\" event supersedes the \"added\" one", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });

      await makeSitemapUrlMembershipEvent({
        projectId: project.id,
        sitemapId: "sm-1",
        pageUrl: "https://example.com/gone",
        event: "added",
        capturedAt: daysAgo(10),
      });
      await makeSitemapUrlMembershipEvent({
        projectId: project.id,
        sitemapId: "sm-1",
        pageUrl: "https://example.com/gone",
        event: "removed",
        capturedAt: daysAgo(5),
      });

      const result = await repo.findLatestSitemapMembership(project.id, [
        "https://example.com/gone",
      ]);

      expect(result).toBeUndefined();
    });
  });

  it("findLatestSitemapMembership resolves present again after a re-\"added\" event following a \"removed\" one", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });

      await makeSitemapUrlMembershipEvent({
        projectId: project.id,
        sitemapId: "sm-1",
        pageUrl: "https://example.com/back",
        event: "added",
        capturedAt: daysAgo(10),
      });
      await makeSitemapUrlMembershipEvent({
        projectId: project.id,
        sitemapId: "sm-1",
        pageUrl: "https://example.com/back",
        event: "removed",
        capturedAt: daysAgo(5),
      });
      await makeSitemapUrlMembershipEvent({
        projectId: project.id,
        sitemapId: "sm-1",
        pageUrl: "https://example.com/back",
        event: "added",
        capturedAt: daysAgo(1),
      });

      const result = await repo.findLatestSitemapMembership(project.id, [
        "https://example.com/back",
      ]);

      expect(result).toEqual(
        expect.objectContaining({ sitemapId: "sm-1" }),
      );
    });
  });

  it("findLiveSitemapMembershipUrlSet returns the set of currently-live urls across multiple pages/sitemaps in one query", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });

      await makeSitemapUrlMembershipEvent({
        projectId: project.id,
        sitemapId: "sm-1",
        pageUrl: "https://example.com/live-1",
        event: "added",
        capturedAt: daysAgo(10),
      });
      await makeSitemapUrlMembershipEvent({
        projectId: project.id,
        sitemapId: "sm-2",
        pageUrl: "https://example.com/live-2",
        event: "added",
        capturedAt: daysAgo(10),
      });
      await makeSitemapUrlMembershipEvent({
        projectId: project.id,
        sitemapId: "sm-1",
        pageUrl: "https://example.com/removed",
        event: "added",
        capturedAt: daysAgo(10),
      });
      await makeSitemapUrlMembershipEvent({
        projectId: project.id,
        sitemapId: "sm-1",
        pageUrl: "https://example.com/removed",
        event: "removed",
        capturedAt: daysAgo(5),
      });

      const urlSet = await repo.findLiveSitemapMembershipUrlSet(project.id, [
        "https://example.com/live-1",
        "https://example.com/live-2",
        "https://example.com/removed",
      ]);

      expect(urlSet).toEqual(
        new Set([
          "https://example.com/live-1",
          "https://example.com/live-2",
        ]),
      );
    });
  });

  it("findLiveSitemapMembershipUrlSet returns an empty set without querying when pageUrls is empty", async () => {
    await withCleanDb(async () => {
      const urlSet = await repo.findLiveSitemapMembershipUrlSet(1, []);
      expect(urlSet).toEqual(new Set());
    });
  });
});
