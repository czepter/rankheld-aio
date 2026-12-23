/** Invitations into a team, and the shared link routes (ADR-013, stage 2). */
import { expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  teamInvitations,
  teamMembers,
  teams,
} from "#server/db/schema.postgres";
import { requireProjectAccess } from "#server/services/projects/access";
import { updateInstanceSettings } from "#server/services/settings/instance-settings";
import { hashInvitationToken } from "#server/services/teams/invitation-token";
import {
  acceptInvitation,
  createInvitation,
  previewInvitation,
} from "#server/services/teams/invitations";
import {
  createTeamInvitation,
  listTeamInvitations,
  revokeTeamInvitation,
} from "#server/services/teams/team-invitations";
import {
  addTeamProperties,
  createTeam,
  deleteTeam,
} from "#server/services/teams/teams";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

import type { ServiceError } from "#server/services/errors";

const rejection = async (promise: Promise<unknown>) =>
  (await promise.then(
    () => null,
    (error: unknown) => error,
  )) as ServiceError | null;

const DAY = 86_400_000;
const NOW = new Date("2026-12-22T12:00:00.000Z");

async function world() {
  const owner = (await makeUser({ id: "ti-owner", email: "owner@example.com" }))
    .id;
  await updateInstanceSettings(owner, { "teams.enabled": true });
  await makeProject({ userId: owner, cuid: "ti-project" });
  const cuid = (await createTeam(owner, "Studio")).team.cuid;
  await addTeamProperties(owner, cuid, ["ti-project"]);
  const send = vi.fn(async () => {});
  const deps = {
    now: () => NOW,
    baseUrl: "https://app.example",
    sendEmail: send,
  };
  const invite = async (
    email: string,
    role: "editor" | "viewer" = "viewer",
  ) => {
    const made = await createTeamInvitation(owner, cuid, { email, role }, deps);
    return { ...made, token: made.link.split("/invite/")[1]! };
  };
  return { owner, cuid, deps, send, invite };
}

describeIntegration("team invitations", () => {
  it("stores only the hash, mails the link once and lists without it", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const made = await w.invite("Guest@Example.com", "editor");
      expect(made.mail).toBe("sent");
      expect(made.link).toBe(`https://app.example/invite/${made.token}`);
      expect(made.invitation).toMatchObject({
        email: "guest@example.com",
        status: "pending",
        expiresAt: new Date(NOW.getTime() + 7 * DAY).toISOString(),
      });
      expect(w.send).toHaveBeenCalledWith(
        expect.objectContaining({
          template: "TeamInvitation",
          to: "guest@example.com",
          locale: "de",
          subject: "Einladung ins Team Studio",
        }),
      );
      const rows = await db.select().from(teamInvitations);
      expect(rows[0]!.tokenSha256).toBe(hashInvitationToken(made.token));
      expect(JSON.stringify(rows)).not.toContain(made.token);
      const list = await listTeamInvitations(w.owner, w.cuid, NOW);
      expect(JSON.stringify(list)).not.toContain(made.token);
      expect(list.invitations).toHaveLength(1);
    });
  });

  it("replaces an open invitation, limits a day and keeps one whose mail failed", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const first = await w.invite("g@example.com");
      await w.invite("g@example.com");
      expect(await previewInvitation(first.token, NOW)).toEqual({
        kind: "team",
        status: "revoked",
      });
      w.send.mockRejectedValueOnce(new Error("smtp down"));
      expect((await w.invite("lost@example.com")).mail).toBe("failed");
      for (let i = 3; i < 20; i += 1) await w.invite(`p${i}@example.com`);
      expect(await rejection(w.invite("over@example.com"))).toMatchObject({
        statusCode: 429,
        data: { code: "invitation_limit", limit: 20 },
      });
      expect(await db.select().from(teamInvitations)).toHaveLength(20);
    });
  });

  it("withdraws, refuses the owner's and a member's address, and is the owner's alone", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const made = await w.invite("g@example.com");
      const revoked = await revokeTeamInvitation(
        w.owner,
        w.cuid,
        made.invitation.cuid,
        NOW,
      );
      expect(revoked.invitation.status).toBe("revoked");
      expect(
        (await rejection(revokeTeamInvitation(w.owner, w.cuid, "nope")))
          ?.statusCode,
      ).toBe(404);
      expect(await rejection(w.invite("owner@example.com"))).toMatchObject({
        data: { code: "already_member" },
      });
      const guest = await makeUser({ id: "ti-g", email: "g@example.com" });
      const second = await w.invite("g@example.com");
      await acceptInvitation(guest.id, second.token, NOW);
      expect(await rejection(w.invite("g@example.com"))).toMatchObject({
        data: { code: "already_member" },
      });
      expect(
        await rejection(
          revokeTeamInvitation(w.owner, w.cuid, second.invitation.cuid),
        ),
      ).toMatchObject({ statusCode: 409, data: { code: "invitation_used" } });
      expect(
        await rejection(listTeamInvitations(guest.id, w.cuid)),
      ).toMatchObject({ statusCode: 403 });
    });
  });

  it("is previewed and accepted through the same link as a property invitation", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const guest = await makeUser({ id: "ti-g", email: "g@example.com" });
      const team = await w.invite("g@example.com", "editor");
      expect(await previewInvitation(team.token, NOW)).toEqual({
        kind: "team",
        status: "pending",
        teamName: "Studio",
        role: "editor",
        email: "g@example.com",
        accountExists: true,
      });
      await makeProject({ userId: w.owner, cuid: "ti-other" });
      const direct = await createInvitation(
        w.owner,
        "ti-other",
        { email: "g@example.com", role: "viewer" },
        w.deps,
      );
      const directToken = direct.link.split("/invite/")[1]!;
      expect(await previewInvitation(directToken, NOW)).toMatchObject({
        kind: "project",
        status: "pending",
      });

      expect(await acceptInvitation(guest.id, team.token, NOW)).toEqual({
        kind: "team",
        team: { cuid: w.cuid, name: "Studio" },
        role: "editor",
        alreadyMember: false,
      });
      await requireProjectAccess(guest.id, "ti-project", "project.write");
      expect(await acceptInvitation(guest.id, directToken, NOW)).toMatchObject({
        kind: "project",
        alreadyMember: false,
      });
      expect(await previewInvitation(team.token, NOW)).toEqual({
        kind: "team",
        status: "used",
      });
    });
  });

  it("refuses a wrong address, used, expired, deleted and switched off", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const guest = await makeUser({ id: "ti-g", email: "g@example.com" });
      const other = await makeUser({ id: "ti-o", email: "o@example.com" });
      const made = await w.invite("g@example.com");

      const wrong = await rejection(
        acceptInvitation(other.id, made.token, NOW),
      );
      expect(wrong).toMatchObject({
        statusCode: 403,
        data: {
          code: "invitation_email_mismatch",
          invitedEmail: "g***@example.com",
        },
      });
      expect(
        await rejection(
          acceptInvitation(
            guest.id,
            made.token,
            new Date(NOW.getTime() + 8 * DAY),
          ),
        ),
      ).toMatchObject({ data: { code: "invitation_expired" } });
      await updateInstanceSettings(w.owner, { "teams.enabled": false });
      for (const action of [
        acceptInvitation(guest.id, made.token, NOW),
        previewInvitation(made.token, NOW),
      ]) {
        expect((await rejection(action))?.statusCode).toBe(404);
      }
      expect(await db.select().from(teamMembers)).toEqual([]);
      await updateInstanceSettings(w.owner, { "teams.enabled": true });
      await deleteTeam(w.owner, w.cuid);
      expect(
        await rejection(acceptInvitation(guest.id, made.token, NOW)),
      ).toMatchObject({
        statusCode: 404,
        data: { code: "invitation_not_found" },
      });
      expect(await db.select().from(teams)).toEqual([]);
    });
  });
});
