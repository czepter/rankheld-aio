import { expect, it } from "vitest";

import * as repo from "#server/repositories/page.repo";
import { makePage, makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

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
});
