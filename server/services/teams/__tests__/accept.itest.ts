import { and, eq } from "drizzle-orm";
import { expect, it } from "vitest";

import { db } from "#server/db";
import { projectInvitations, projectMembers } from "#server/db/schema.postgres";
import { claimOpen } from "#server/repositories/project-invitation.repo";
import { updateInstanceSettings } from "#server/services/settings/instance-settings";
import { hashInvitationToken } from "#server/services/teams/invitation-token";
import {
  acceptInvitation,
  previewInvitation,
} from "#server/services/teams/invitations";
import {
  makeProject,
  makeProjectInvitation,
  makeProjectMember,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

import type { ServiceError } from "#server/services/errors";

const NOW = new Date("2026-12-20T10:00:00.000Z");
const DAY = 86_400_000;

async function world() {
  const owner = await makeUser({ id: "acc-owner", email: "owner@example.com" });
  const project = await makeProject({
    userId: owner.id,
    cuid: "acc-project",
    name: "Acc Project",
  });
  await updateInstanceSettings(owner.id, { "teams.enabled": true });
  return { owner, project };
}

/** An invitation as the invite service stores it, with a token we know. */
async function invite(
  projectId: number,
  email: string,
  extra: Partial<Parameters<typeof makeProjectInvitation>[0]> = {},
) {
  const token = `token-${Math.random().toString(36).slice(2)}`;
  const row = await makeProjectInvitation({
    projectId,
    email,
    tokenSha256: hashInvitationToken(token),
    expiresAt: new Date(NOW.getTime() + 7 * DAY),
    ...extra,
  });
  return { token, id: row.id };
}

const rejection = async (promise: Promise<unknown>) =>
  (await promise.then(
    () => null,
    (error: unknown) => error,
  )) as ServiceError | null;

const membersOf = (projectId: number) =>
  db
    .select()
    .from(projectMembers)
    .where(eq(projectMembers.projectId, projectId));

describeIntegration("accepting an invitation", () => {
  it("makes the account a member with the invited role and uses the invitation up", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const guest = await makeUser({
        id: "acc-guest",
        email: "Guest@Example.com",
      });
      const { token, id } = await invite(w.project.id, "guest@example.com", {
        role: "editor",
        invitedBy: w.owner.id,
      });

      const accepted = await acceptInvitation(guest.id, token, NOW);
      expect(accepted).toEqual({
        kind: "project",
        project: { cuid: "acc-project", name: "Acc Project" },
        role: "editor",
        alreadyMember: false,
      });
      const members = await membersOf(w.project.id);
      expect(members).toHaveLength(1);
      expect(members[0]).toMatchObject({
        userId: guest.id,
        role: "editor",
        invitedBy: w.owner.id,
      });
      const [row] = await db
        .select()
        .from(projectInvitations)
        .where(eq(projectInvitations.id, id));
      expect(row!.usedAt).toEqual(NOW);
    });
  });

  it("works for a person who registers after the invitation was sent", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const { token } = await invite(w.project.id, "later@example.com");

      const before = await previewInvitation(token, NOW);
      expect(before).toEqual({
        kind: "project",
        status: "pending",
        projectName: "Acc Project",
        role: "viewer",
        email: "later@example.com",
        accountExists: false,
      });

      const registered = await makeUser({
        id: "acc-later",
        email: "later@example.com",
      });
      expect(await previewInvitation(token, NOW)).toMatchObject({
        accountExists: true,
      });
      await acceptInvitation(registered.id, token, NOW);
      expect(await membersOf(w.project.id)).toHaveLength(1);
    });
  });

  it("refuses another account with a clear message and leaves the invitation open", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const other = await makeUser({
        id: "acc-other",
        email: "other@example.com",
      });
      const { token, id } = await invite(w.project.id, "person@example.com");

      const error = await rejection(acceptInvitation(other.id, token, NOW));
      expect(error).toMatchObject({
        statusCode: 403,
        data: {
          code: "invitation_email_mismatch",
          invitedEmail: "p***@example.com",
        },
      });
      expect(error!.message).toMatch(/different e-mail address/);
      expect(JSON.stringify(error!.data)).not.toContain("person@example.com");
      expect(await membersOf(w.project.id)).toEqual([]);
      const [row] = await db
        .select()
        .from(projectInvitations)
        .where(eq(projectInvitations.id, id));
      expect(row!.usedAt).toBeNull();
    });
  });

  it("tells used, revoked, expired and unknown apart", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const guest = await makeUser({ id: "acc-guest", email: "g@example.com" });
      const used = await invite(w.project.id, "g@example.com", { usedAt: NOW });
      const revoked = await invite(w.project.id, "g@example.com", {
        revokedAt: NOW,
      });
      const expired = await invite(w.project.id, "g@example.com", {
        expiresAt: new Date(NOW.getTime() - 1000),
      });

      const cases: [string, number, string][] = [
        [used.token, 409, "invitation_used"],
        [revoked.token, 410, "invitation_revoked"],
        [expired.token, 410, "invitation_expired"],
        ["no-such-token", 404, "invitation_not_found"],
      ];
      for (const [token, statusCode, code] of cases) {
        expect(
          await rejection(acceptInvitation(guest.id, token, NOW)),
          code,
        ).toMatchObject({ statusCode, data: { code } });
      }
      expect(await membersOf(w.project.id)).toEqual([]);
    });
  });

  it("shows only the state of a link that no longer works", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const used = await invite(w.project.id, "g@example.com", { usedAt: NOW });
      const expired = await invite(w.project.id, "g@example.com", {
        expiresAt: new Date(NOW.getTime() - 1000),
      });
      expect(await previewInvitation(used.token, NOW)).toEqual({
        kind: "project",
        status: "used",
      });
      expect(await previewInvitation(expired.token, NOW)).toEqual({
        kind: "project",
        status: "expired",
      });
      expect(
        await rejection(previewInvitation("no-such-token", NOW)),
      ).toMatchObject({ statusCode: 404 });
    });
  });

  it("does not let the owner accept an invitation to their own project", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const { token, id } = await invite(w.project.id, "owner@example.com");
      expect(
        await rejection(acceptInvitation(w.owner.id, token, NOW)),
      ).toMatchObject({ statusCode: 409, data: { code: "already_member" } });
      const [row] = await db
        .select()
        .from(projectInvitations)
        .where(eq(projectInvitations.id, id));
      expect(row!.usedAt).toBeNull();
    });
  });

  it("uses the invitation up but keeps the role of someone who already is a member", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const guest = await makeUser({ id: "acc-guest", email: "g@example.com" });
      await makeProjectMember({
        projectId: w.project.id,
        userId: guest.id,
        role: "editor",
      });
      const { token } = await invite(w.project.id, "g@example.com", {
        role: "viewer",
      });
      const accepted = await acceptInvitation(guest.id, token, NOW);
      expect(accepted).toMatchObject({ role: "viewer", alreadyMember: true });
      const members = await membersOf(w.project.id);
      expect(members).toHaveLength(1);
      expect(members[0]!.role).toBe("editor");
    });
  });

  it("is valid once when it is accepted twice at the same moment", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const guest = await makeUser({ id: "acc-guest", email: "g@example.com" });
      const { token } = await invite(w.project.id, "g@example.com");

      const results = await Promise.allSettled(
        Array.from({ length: 8 }, () => acceptInvitation(guest.id, token, NOW)),
      );
      const ok = results.filter((r) => r.status === "fulfilled");
      const failed = results.filter(
        (r): r is PromiseRejectedResult => r.status === "rejected",
      );
      expect(ok).toHaveLength(1);
      expect(failed).toHaveLength(7);
      for (const f of failed) {
        expect(f.reason).toMatchObject({
          statusCode: 409,
          data: { code: "invitation_used" },
        });
      }
      expect(await membersOf(w.project.id)).toHaveLength(1);
    });
  });

  it("claims an invitation once at the repository too, and not after it ran out", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const guest = await makeUser({ id: "acc-guest", email: "g@example.com" });
      const open = await invite(w.project.id, "g@example.com");
      const ended = await invite(w.project.id, "g@example.com", {
        expiresAt: new Date(NOW.getTime() - 1000),
      });
      const claims = await Promise.all(
        Array.from({ length: 5 }, () =>
          claimOpen({ invitationId: open.id, userId: guest.id, now: NOW }),
        ),
      );
      expect(claims.filter(Boolean)).toHaveLength(1);
      expect(
        await claimOpen({ invitationId: ended.id, userId: guest.id, now: NOW }),
      ).toBeNull();
      const rows = await db
        .select()
        .from(projectMembers)
        .where(
          and(
            eq(projectMembers.projectId, w.project.id),
            eq(projectMembers.userId, guest.id),
          ),
        );
      expect(rows).toHaveLength(1);
    });
  });

  it("answers 404 and consumes nothing while teams are off", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const guest = await makeUser({ id: "acc-guest", email: "g@example.com" });
      const { token, id } = await invite(w.project.id, "g@example.com");
      await updateInstanceSettings(w.owner.id, { "teams.enabled": false });

      expect(
        await rejection(acceptInvitation(guest.id, token, NOW)),
      ).toMatchObject({ statusCode: 404 });
      expect(await rejection(previewInvitation(token, NOW))).toMatchObject({
        statusCode: 404,
      });
      expect(await membersOf(w.project.id)).toEqual([]);
      const [row] = await db
        .select()
        .from(projectInvitations)
        .where(eq(projectInvitations.id, id));
      expect(row!.usedAt).toBeNull();
    });
  });
});
