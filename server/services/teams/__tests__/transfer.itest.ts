import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import { db } from "#server/db";
import {
  projectGscProperties,
  projectMembers,
  projects,
  projectShareLinks,
} from "#server/db/schema.postgres";
import {
  getWeeklyReport,
  setWeeklyReport,
} from "#server/services/notifications/weekly-report";
import { updateInstanceSettings } from "#server/services/settings/instance-settings";
import { requireProjectAccess } from "#server/services/projects/access";
import { listMembers, transferProject } from "#server/services/teams/members";
import {
  makeGscProperty,
  makeProject,
  makeProjectMember,
  makeProjectShareLink,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

import type { ServiceError } from "#server/services/errors";

const rejection = async (promise: Promise<unknown>) =>
  (await promise.then(
    () => null,
    (error: unknown) => error,
  )) as ServiceError | null;

async function world() {
  const owner = await makeUser({ id: "tr-owner", email: "owner@example.com" });
  const editor = await makeUser({
    id: "tr-editor",
    email: "editor@example.com",
  });
  const viewer = await makeUser({
    id: "tr-viewer",
    email: "viewer@example.com",
  });
  const stranger = await makeUser({ id: "tr-stranger" });
  const project = await makeProject({ userId: owner.id, cuid: "tr-project" });
  const editorRow = await makeProjectMember({
    projectId: project.id,
    userId: editor.id,
    role: "editor",
  });
  const viewerRow = await makeProjectMember({
    projectId: project.id,
    userId: viewer.id,
    role: "viewer",
  });
  await updateInstanceSettings(owner.id, { "teams.enabled": true });
  return { owner, editor, viewer, stranger, project, editorRow, viewerRow };
}

const membersOf = (projectId: number) =>
  db
    .select()
    .from(projectMembers)
    .where(eq(projectMembers.projectId, projectId));

const ownerOf = async (projectId: number) =>
  (
    await db
      .select({ userId: projects.userId })
      .from(projects)
      .where(eq(projects.id, projectId))
  )[0]?.userId;

describeIntegration("ownership transfer", () => {
  it("swaps the owner, makes the old owner editor and releases their Google link", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const other = await makeProject({ userId: w.owner.id, cuid: "tr-other" });
      const property = await makeGscProperty({
        projectId: w.project.id,
        userId: w.owner.id,
      });
      const otherProperty = await makeGscProperty({
        projectId: other.id,
        userId: w.owner.id,
      });

      const result = await transferProject(
        w.owner.id,
        "tr-project",
        w.editorRow.cuid,
      );

      expect(result).toEqual({ transferred: true, connectionsReleased: 1 });
      expect(await ownerOf(w.project.id)).toBe(w.editor.id);
      const rows = await membersOf(w.project.id);
      expect(rows.map((m) => [m.userId, m.role]).sort()).toEqual([
        [w.owner.id, "editor"],
        [w.viewer.id, "viewer"],
      ]);
      const [row] = await db
        .select()
        .from(projectGscProperties)
        .where(eq(projectGscProperties.id, property.id));
      expect(row!.gscConnectionId).toBeNull();
      // Another project of the old owner keeps its connection and its owner.
      const [otherRow] = await db
        .select()
        .from(projectGscProperties)
        .where(eq(projectGscProperties.id, otherProperty.id));
      expect(otherRow!.gscConnectionId).not.toBeNull();
      expect(await ownerOf(other.id)).toBe(w.owner.id);

      const list = await listMembers(w.editor.id, "tr-project");
      expect(list.role).toBe("owner");
      expect(list.members.map((m) => m.email)).toEqual([
        "editor@example.com",
        "viewer@example.com",
        "owner@example.com",
      ]);
      // The old owner is an editor now: writes, but no longer manages people.
      await requireProjectAccess(w.owner.id, "tr-project", "project.write");
      for (const capability of ["members.manage", "project.delete"] as const) {
        expect(
          (
            await rejection(
              requireProjectAccess(w.owner.id, "tr-project", capability),
            )
          )?.statusCode,
        ).toBe(403);
      }
      await requireProjectAccess(w.editor.id, "tr-project", "project.delete");
    });
  });

  it("switches the weekly report on again for the new owner", async () => {
    await withCleanDb(async () => {
      const w = await world();
      await setWeeklyReport(w.owner.id, "tr-project", false);

      await transferProject(w.owner.id, "tr-project", w.editorRow.cuid);

      expect(await getWeeklyReport(w.editor.id, "tr-project")).toMatchObject({
        enabled: true,
      });
    });
  });

  it("revokes the open share links and leaves ended ones and other projects alone", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const other = await makeProject({ userId: w.owner.id, cuid: "tr-other" });
      const before = new Date("2026-01-01T00:00:00.000Z");
      const open = await makeProjectShareLink({ projectId: w.project.id });
      const expired = await makeProjectShareLink({
        projectId: w.project.id,
        expiresAt: before,
      });
      const revoked = await makeProjectShareLink({
        projectId: w.project.id,
        revokedAt: before,
      });
      const elsewhere = await makeProjectShareLink({ projectId: other.id });

      await transferProject(w.owner.id, "tr-project", w.editorRow.cuid);

      const rows = await db.select().from(projectShareLinks);
      const revokedAt = (id: number) =>
        rows.find((row) => row.id === id)!.revokedAt;
      expect(revokedAt(open.id)).not.toBeNull();
      expect(revokedAt(expired.id)).toBeNull();
      expect(revokedAt(revoked.id)).toEqual(before);
      expect(revokedAt(elsewhere.id)).toBeNull();
    });
  });

  it("may hand the project to a viewer", async () => {
    await withCleanDb(async () => {
      const w = await world();
      await transferProject(w.owner.id, "tr-project", w.viewerRow.cuid);
      expect(await ownerOf(w.project.id)).toBe(w.viewer.id);
    });
  });

  it("is the owner's alone; editor, viewer and strangers cannot start it", async () => {
    await withCleanDb(async () => {
      const w = await world();
      for (const actor of [w.editor, w.viewer]) {
        expect(
          (
            await rejection(
              transferProject(actor.id, "tr-project", w.viewerRow.cuid),
            )
          )?.statusCode,
        ).toBe(403);
      }
      expect(
        (
          await rejection(
            transferProject(w.stranger.id, "tr-project", w.viewerRow.cuid),
          )
        )?.statusCode,
      ).toBe(404);
      expect(await ownerOf(w.project.id)).toBe(w.owner.id);
      expect(await membersOf(w.project.id)).toHaveLength(2);
    });
  });

  it("needs a member of this project", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const other = await makeProject({ userId: w.owner.id, cuid: "tr-other" });
      const foreign = await makeProjectMember({
        projectId: other.id,
        userId: w.stranger.id,
        role: "editor",
      });
      for (const memberCuid of ["unknown-member", foreign.cuid]) {
        const error = await rejection(
          transferProject(w.owner.id, "tr-project", memberCuid),
        );
        expect(error?.statusCode).toBe(404);
        expect(error?.data?.code).toBe("member_not_found");
      }
      expect(await ownerOf(w.project.id)).toBe(w.owner.id);
    });
  });

  it("lets only one of two simultaneous hand-overs win", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const results = await Promise.allSettled([
        transferProject(w.owner.id, "tr-project", w.editorRow.cuid),
        transferProject(w.owner.id, "tr-project", w.viewerRow.cuid),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const lost = results.find((r) => r.status === "rejected");
      expect([403, 409]).toContain(
        (lost as PromiseRejectedResult).reason.statusCode,
      );
      const owner = await ownerOf(w.project.id);
      expect([w.editor.id, w.viewer.id]).toContain(owner);
      // One owner, no row for them, the old owner listed once.
      const rows = await membersOf(w.project.id);
      expect(rows.map((m) => m.userId)).not.toContain(owner);
      expect(rows.filter((m) => m.userId === w.owner.id)).toHaveLength(1);
      expect(rows).toHaveLength(2);
    });
  });

  it("changes nothing while teams are off", async () => {
    await withCleanDb(async () => {
      const w = await world();
      await updateInstanceSettings(w.owner.id, { "teams.enabled": false });
      expect(
        (
          await rejection(
            transferProject(w.owner.id, "tr-project", w.editorRow.cuid),
          )
        )?.statusCode,
      ).toBe(404);
      expect(await ownerOf(w.project.id)).toBe(w.owner.id);
    });
  });
});
