import { expect, it } from "vitest";

import * as repo from "#server/repositories/mcp-project-context.repo";
import {
  makeMcpProjectContext,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

describeIntegration("mcp-project-context.repo", () => {
  it("listByProjectAndUser excludes another project's context rows", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const projectA = await makeProject({ userId: user.id, cuid: "proj-a" });
      const projectB = await makeProject({ userId: user.id, cuid: "proj-b" });

      await makeMcpProjectContext({
        projectId: projectA.id,
        userId: user.id,
        contextKey: "mine",
        content: "belongs to project A",
      });
      await makeMcpProjectContext({
        projectId: projectB.id,
        userId: user.id,
        contextKey: "mine",
        content: "belongs to project B",
      });

      const rows = await repo.listByProjectAndUser(projectA.id, user.id);

      expect(rows).toEqual([
        { contextKey: "mine", content: "belongs to project A" },
      ]);
    });
  });

  it("listByProjectAndUser excludes another user's context rows for the same project", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const other = await makeUser();
      const project = await makeProject({ userId: owner.id });

      await makeMcpProjectContext({
        projectId: project.id,
        userId: other.id,
        contextKey: "not-mine",
      });

      const rows = await repo.listByProjectAndUser(project.id, owner.id);

      expect(rows).toEqual([]);
    });
  });

  it("upsert inserts a new context row", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });

      const row = await repo.upsert({
        projectId: project.id,
        userId: user.id,
        contextKey: "brand-voice",
        content: "casual and direct",
        contentType: "text/markdown",
        sourceClientId: "client-1",
      });

      expect(row.content).toBe("casual and direct");

      const rows = await repo.listByProjectAndUser(project.id, user.id);
      expect(rows).toEqual([
        { contextKey: "brand-voice", content: "casual and direct" },
      ]);
    });
  });

  it("upsert overwrites content/contentType/sourceClientId on a conflicting (projectId, userId, contextKey)", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });

      const first = await repo.upsert({
        projectId: project.id,
        userId: user.id,
        contextKey: "brand-voice",
        content: "casual and direct",
        contentType: "text/markdown",
        sourceClientId: "client-1",
      });

      const second = await repo.upsert({
        projectId: project.id,
        userId: user.id,
        contextKey: "brand-voice",
        content: "formal and precise",
        contentType: "text/plain",
        sourceClientId: "client-2",
      });

      expect(second.cuid).toBe(first.cuid);
      expect(second.content).toBe("formal and precise");
      expect(second.contentType).toBe("text/plain");
      expect(second.sourceClientId).toBe("client-2");

      const rows = await repo.listByProjectAndUser(project.id, user.id);
      expect(rows).toEqual([
        { contextKey: "brand-voice", content: "formal and precise" },
      ]);
    });
  });
});
