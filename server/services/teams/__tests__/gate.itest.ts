import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import { db } from "#server/db";
import { projectInvitations, projects } from "#server/db/schema.postgres";
import { ServiceError } from "#server/services/errors";
import { updateInstanceSettings } from "#server/services/settings/instance-settings";
import {
  assertTeamsEnabled,
  isTeamsEnabled,
} from "#server/services/teams/gate";
import {
  makeProject,
  makeProjectInvitation,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

describeIntegration("teams switch and invitation table", () => {
  it("is off on a fresh instance and answers 404", async () => {
    await withCleanDb(async () => {
      expect(await isTeamsEnabled()).toBe(false);
      const error = await assertTeamsEnabled().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ServiceError);
      expect((error as ServiceError).statusCode).toBe(404);
    });
  });

  it("opens once an admin switches it on, and closes again", async () => {
    await withCleanDb(async () => {
      const admin = await makeUser({ id: "teams-admin" });
      await updateInstanceSettings(admin.id, { "teams.enabled": true });
      expect(await isTeamsEnabled()).toBe(true);
      await expect(assertTeamsEnabled()).resolves.toBeUndefined();
      await updateInstanceSettings(admin.id, { "teams.enabled": false });
      expect(await isTeamsEnabled()).toBe(false);
    });
  });

  it("stores an invitation, refuses a second row with the same token and a role that is not editor or viewer", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "inv-owner" });
      const project = await makeProject({ userId: owner.id });
      await makeProjectInvitation({
        projectId: project.id,
        email: "Person@Example.com",
        tokenSha256: "same-hash",
      });
      const [row] = await db
        .select()
        .from(projectInvitations)
        .where(eq(projectInvitations.projectId, project.id));
      expect(row).toMatchObject({
        email: "person@example.com",
        role: "viewer",
        usedAt: null,
        revokedAt: null,
      });

      await expect(
        makeProjectInvitation({
          projectId: project.id,
          email: "other@example.com",
          tokenSha256: "same-hash",
        }),
      ).rejects.toThrow();
      await expect(
        db.insert(projectInvitations).values({
          projectId: project.id,
          email: "x@example.com",
          role: "admin" as never,
          tokenSha256: "another-hash",
          expiresAt: new Date(Date.now() + 1000),
        }),
      ).rejects.toThrow();
    });
  });

  it("removes the invitations with the project", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "inv-owner-2" });
      const project = await makeProject({ userId: owner.id });
      await makeProjectInvitation({
        projectId: project.id,
        email: "a@example.com",
      });
      await db.delete(projects).where(eq(projects.id, project.id));
      const left = await db
        .select()
        .from(projectInvitations)
        .where(eq(projectInvitations.projectId, project.id));
      expect(left).toEqual([]);
    });
  });
});
