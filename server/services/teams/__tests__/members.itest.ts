import { and, eq, isNull } from "drizzle-orm";
import { expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  mcpApiKeys,
  mcpOauthConsents,
  mcpOauthRefreshTokens,
  projectGscProperties,
  projectMembers,
} from "#server/db/schema.postgres";
import { updateInstanceSettings } from "#server/services/settings/instance-settings";
import {
  changeMemberRole,
  leaveProject,
  listMembers,
  removeMember,
} from "#server/services/teams/members";
import {
  makeGscProperty,
  makeProject,
  makeProjectMember,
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
  const owner = await makeUser({ id: "mem-owner", email: "owner@example.com" });
  const editor = await makeUser({
    id: "mem-editor",
    email: "editor@example.com",
  });
  const viewer = await makeUser({
    id: "mem-viewer",
    email: "viewer@example.com",
  });
  const stranger = await makeUser({ id: "mem-stranger" });
  const project = await makeProject({ userId: owner.id, cuid: "mem-project" });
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

async function giveGrants(userId: string, projectIds: number[] | null) {
  await db.insert(mcpApiKeys).values({
    userId,
    name: "key",
    keyHash: `hash-${userId}`,
    keyHint: "abcd",
    scopes: ["rankheld:project:read"],
    projectIds,
    expiresAt: new Date(Date.now() + 86_400_000),
  });
  await db.insert(mcpOauthConsents).values({
    clientId: "client",
    userId,
    resource: "https://example.com/mcp",
    scope: "rankheld:project:read",
  });
  await db.insert(mcpOauthRefreshTokens).values({
    tokenHash: `rt-${userId}`,
    familyId: `fam-${userId}`,
    clientId: "client",
    userId,
    resource: "https://example.com/mcp",
    scope: "rankheld:project:read",
    expiresAt: new Date(Date.now() + 86_400_000),
  });
}

describeIntegration("project members", () => {
  it("lists the owner first and tells the caller their role; every role may read", async () => {
    await withCleanDb(async () => {
      const w = await world();
      for (const [user, role] of [
        [w.owner, "owner"],
        [w.editor, "editor"],
        [w.viewer, "viewer"],
      ] as const) {
        const list = await listMembers(user.id, "mem-project");
        expect(list.role).toBe(role);
        expect(list.members.map((m) => m.role)).toEqual([
          "owner",
          "editor",
          "viewer",
        ]);
        expect(list.members.find((m) => m.isSelf)?.role).toBe(role);
      }
      expect(
        (await rejection(listMembers(w.stranger.id, "mem-project")))
          ?.statusCode,
      ).toBe(404);
    });
  });

  it("changes a role for the owner only", async () => {
    await withCleanDb(async () => {
      const w = await world();
      expect(
        await changeMemberRole(
          w.owner.id,
          "mem-project",
          w.viewerRow.cuid,
          "editor",
        ),
      ).toEqual({ cuid: w.viewerRow.cuid, role: "editor" });
      expect((await membersOf(w.project.id)).map((m) => m.role).sort()).toEqual(
        ["editor", "editor"],
      );
      for (const actor of [w.editor, w.viewer]) {
        const error = await rejection(
          changeMemberRole(actor.id, "mem-project", w.viewerRow.cuid, "viewer"),
        );
        expect(error?.statusCode).toBe(403);
      }
      expect(
        (
          await rejection(
            changeMemberRole(
              w.stranger.id,
              "mem-project",
              w.viewerRow.cuid,
              "viewer",
            ),
          )
        )?.statusCode,
      ).toBe(404);
      expect(
        (
          await rejection(
            changeMemberRole(
              w.owner.id,
              "mem-project",
              "no-such-member",
              "viewer",
            ),
          )
        )?.data,
      ).toMatchObject({ code: "member_not_found" });
    });
  });

  it("removes a member: access ends, key selection narrows, Google link is released, streams are told", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const other = await makeProject({
        userId: w.owner.id,
        cuid: "mem-other",
      });
      await giveGrants(w.editor.id, [w.project.id, other.id]);
      // The editor once owned the connection (e.g. a former owner).
      const property = await makeGscProperty({
        projectId: w.project.id,
        userId: w.editor.id,
      });
      const publishRevoked = vi.fn(async () => {});

      await removeMember(w.owner.id, "mem-project", w.editorRow.cuid, {
        publishRevoked,
      });

      expect((await membersOf(w.project.id)).map((m) => m.userId)).toEqual([
        w.viewer.id,
      ]);
      expect(
        (await rejection(listMembers(w.editor.id, "mem-project")))?.statusCode,
      ).toBe(404);
      const [key] = await db.select().from(mcpApiKeys);
      expect(key!.projectIds).toEqual([other.id]);
      const [row] = await db
        .select()
        .from(projectGscProperties)
        .where(eq(projectGscProperties.id, property.id));
      expect(row!.gscConnectionId).toBeNull();
      expect(publishRevoked).toHaveBeenCalledWith(w.project.id, w.editor.id);
      // Sent with the person who lost access, nobody else.
      expect(publishRevoked).toHaveBeenCalledTimes(1);
    });
  });

  it("revokes agent consents and refresh tokens only when no project is left", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const second = await makeProject({
        userId: w.owner.id,
        cuid: "mem-second",
      });
      await makeProjectMember({
        projectId: second.id,
        userId: w.editor.id,
        role: "viewer",
      });
      await giveGrants(w.editor.id, null);
      await giveGrants(w.viewer.id, null);
      const noop = { publishRevoked: async () => {} };

      // The editor keeps the second project: grants stay.
      await removeMember(w.owner.id, "mem-project", w.editorRow.cuid, noop);
      const open = (userId: string) =>
        db
          .select()
          .from(mcpOauthConsents)
          .where(
            and(
              eq(mcpOauthConsents.userId, userId),
              isNull(mcpOauthConsents.revokedAt),
            ),
          );
      expect(await open(w.editor.id)).toHaveLength(1);

      // The viewer has nothing left: consent and refresh token are revoked.
      await removeMember(w.owner.id, "mem-project", w.viewerRow.cuid, noop);
      expect(await open(w.viewer.id)).toHaveLength(0);
      const tokens = await db
        .select()
        .from(mcpOauthRefreshTokens)
        .where(
          and(
            eq(mcpOauthRefreshTokens.userId, w.viewer.id),
            isNull(mcpOauthRefreshTokens.revokedAt),
          ),
        );
      expect(tokens).toHaveLength(0);
    });
  });

  it("only the owner removes; the owner is not removable and cannot leave", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const noop = { publishRevoked: async () => {} };
      for (const actor of [w.editor, w.viewer]) {
        expect(
          (
            await rejection(
              removeMember(actor.id, "mem-project", w.viewerRow.cuid, noop),
            )
          )?.statusCode,
        ).toBe(403);
      }
      expect(await membersOf(w.project.id)).toHaveLength(2);
      const leave = await rejection(
        leaveProject(w.owner.id, "mem-project", noop),
      );
      expect(leave?.statusCode).toBe(409);
      expect(leave?.data).toMatchObject({ code: "owner_cannot_leave" });
      // A second removal of the same person is a clean 404, not a repeat.
      await removeMember(w.owner.id, "mem-project", w.viewerRow.cuid, noop);
      expect(
        (
          await rejection(
            removeMember(w.owner.id, "mem-project", w.viewerRow.cuid, noop),
          )
        )?.statusCode,
      ).toBe(404);
    });
  });

  it("lets an editor and a viewer leave on their own", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const publishRevoked = vi.fn(async () => {});
      await leaveProject(w.editor.id, "mem-project", { publishRevoked });
      await leaveProject(w.viewer.id, "mem-project", { publishRevoked });
      expect(await membersOf(w.project.id)).toEqual([]);
      expect(publishRevoked).toHaveBeenCalledTimes(2);
      expect(
        (
          await rejection(
            leaveProject(w.editor.id, "mem-project", { publishRevoked }),
          )
        )?.statusCode,
      ).toBe(404);
      expect(
        (
          await rejection(
            leaveProject(w.stranger.id, "mem-project", { publishRevoked }),
          )
        )?.statusCode,
      ).toBe(404);
    });
  });

  it("only takes access away while teams are off: 404 for everything else", async () => {
    await withCleanDb(async () => {
      const w = await world();
      await updateInstanceSettings(w.owner.id, { "teams.enabled": false });
      const noop = { publishRevoked: async () => {} };
      const calls = [
        listMembers(w.owner.id, "mem-project"),
        changeMemberRole(w.owner.id, "mem-project", w.viewerRow.cuid, "editor"),
      ];
      for (const call of calls) {
        expect((await rejection(call))?.statusCode).toBe(404);
      }
      expect((await membersOf(w.project.id)).map((m) => m.role).sort()).toEqual(
        ["editor", "viewer"],
      );

      await removeMember(w.owner.id, "mem-project", w.viewerRow.cuid, noop);
      await leaveProject(w.editor.id, "mem-project", noop);
      expect(await membersOf(w.project.id)).toEqual([]);
    });
  });
});
