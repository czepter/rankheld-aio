import { expect, it } from "vitest";

import * as repo from "#server/repositories/tracked-competitor.repo";
import {
  makeProject,
  makeTrackedCompetitor,
  makeTrackedCompetitorDecline,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

describeIntegration("tracked-competitor.repo", () => {
  it("listByProject excludes another project's competitor", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const projectA = await makeProject({ userId: user.id, cuid: "proj-a" });
      const projectB = await makeProject({ userId: user.id, cuid: "proj-b" });
      await makeTrackedCompetitor({
        projectId: projectA.id,
        domain: "mine.example",
      });
      await makeTrackedCompetitor({
        projectId: projectB.id,
        domain: "theirs.example",
      });

      const rows = await repo.listByProject(projectA.id);

      expect(rows.map((r) => r.domain)).toEqual(["mine.example"]);
    });
  });

  it("listByProject returns rows ordered by id (creation order), not insertion-order-agnostic", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      // Domain names deliberately reverse-alphabetical vs. insertion order, so
      // a test that merely happened to pass under an alphabetical or a
      // Postgres-heap-default ordering would be caught by this assertion.
      await makeTrackedCompetitor({
        projectId: project.id,
        domain: "zeta.example",
      });
      await makeTrackedCompetitor({
        projectId: project.id,
        domain: "alpha.example",
      });
      await makeTrackedCompetitor({
        projectId: project.id,
        domain: "mid.example",
      });

      const rows = await repo.listByProject(project.id);

      expect(rows.map((r) => r.domain)).toEqual([
        "zeta.example",
        "alpha.example",
        "mid.example",
      ]);
    });
  });

  it("findByProjectAndCuid returns undefined for another project's competitor", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const projectA = await makeProject({ userId: user.id, cuid: "proj-a" });
      const projectB = await makeProject({ userId: user.id, cuid: "proj-b" });
      await makeTrackedCompetitor({
        projectId: projectB.id,
        domain: "theirs.example",
        cuid: "shared",
      });

      const row = await repo.findByProjectAndCuid(projectA.id, "shared");

      expect(row).toBeUndefined();
    });
  });

  it("listDeclinedDomainsByProject excludes another project's decline", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const projectA = await makeProject({ userId: user.id, cuid: "proj-a" });
      const projectB = await makeProject({ userId: user.id, cuid: "proj-b" });
      await makeTrackedCompetitorDecline({
        projectId: projectA.id,
        domain: "declined.example",
      });
      await makeTrackedCompetitorDecline({
        projectId: projectB.id,
        domain: "other.example",
      });

      const rows = await repo.listDeclinedDomainsByProject(projectA.id);

      expect(rows.map((r) => r.domain)).toEqual(["declined.example"]);
    });
  });

  it("insertDeclineIgnoringDuplicate is idempotent on a repeat decline", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });

      await repo.insertDeclineIgnoringDuplicate(project.id, "declined.example");
      await repo.insertDeclineIgnoringDuplicate(project.id, "declined.example");

      const rows = await repo.listDeclinedDomainsByProject(project.id);
      expect(rows).toHaveLength(1);
    });
  });
});
