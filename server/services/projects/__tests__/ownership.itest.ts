import { expect, it } from "vitest";

import { asSystem } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { requireOwnedProject } from "#server/services/projects/ownership";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

describeIntegration("requireOwnedProject", () => {
  it("returns the project when the user owns it", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });

      const found = await requireOwnedProject(user.id, project.cuid);
      expect(found.id).toBe(project.id);
    });
  });

  it("throws ServiceError 404 when another user owns it", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const intruder = await makeUser();
      const project = await makeProject({ userId: owner.id });

      await expect(
        requireOwnedProject(intruder.id, project.cuid),
      ).rejects.toBeInstanceOf(ServiceError);
      await expect(
        requireOwnedProject(intruder.id, project.cuid),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  it("throws ServiceError 404 when the project does not exist", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      await expect(
        requireOwnedProject(user.id, "no-such-project"),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  it("a user actor cannot reach another user's project (ownership check proof)", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const intruder = await makeUser();
      const project = await makeProject({ userId: owner.id });

      // Same assertion as "throws ServiceError 404 when another user owns
      // it" above, phrased as the explicit cross-user isolation guarantee:
      // this is the test that gets its check temporarily removed to prove
      // it actually fails without the ownership check (see PR description /
      // task report for the captured before/after output).
      await expect(
        requireOwnedProject(intruder.id, project.cuid),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  it("a system actor resolves the project without an ownership check", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id });

      const found = await requireOwnedProject(
        asSystem("test-system-actor"),
        project.cuid,
      );
      expect(found.id).toBe(project.id);
    });
  });

  it("a system actor still 404s when the project does not exist", async () => {
    await withCleanDb(async () => {
      await expect(
        requireOwnedProject(asSystem("test-system-actor"), "no-such-project"),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });
});
