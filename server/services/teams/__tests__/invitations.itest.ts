import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";

import { db } from "#server/db";
import { projectInvitations, projectMembers } from "#server/db/schema.postgres";
import type { ServiceError } from "#server/services/errors";
import { updateInstanceSettings } from "#server/services/settings/instance-settings";
import { hashInvitationToken } from "#server/services/teams/invitation-token";
import {
  INVITATION_TTL_DAYS,
  INVITATIONS_PER_DAY,
  createInvitation,
  listInvitations,
  revokeInvitation,
} from "#server/services/teams/invitations";
import {
  makeProject,
  makeProjectInvitation,
  makeProjectMember,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const NOW = new Date("2026-12-20T10:00:00.000Z");
const BASE = "https://app.example.com";

async function world() {
  const owner = await makeUser({ id: "inv-owner", email: "owner@example.com" });
  const editor = await makeUser({
    id: "inv-editor",
    email: "editor@example.com",
  });
  const viewer = await makeUser({
    id: "inv-viewer",
    email: "viewer@example.com",
  });
  const stranger = await makeUser({ id: "inv-stranger" });
  const project = await makeProject({ userId: owner.id, cuid: "inv-project" });
  await makeProjectMember({
    projectId: project.id,
    userId: editor.id,
    role: "editor",
  });
  await makeProjectMember({
    projectId: project.id,
    userId: viewer.id,
    role: "viewer",
  });
  await updateInstanceSettings(owner.id, { "teams.enabled": true });
  return { owner, editor, viewer, stranger, project };
}

const deps = (send = vi.fn(async () => {})) => ({
  now: () => NOW,
  baseUrl: BASE,
  sendEmail: send as never,
});

const rejection = async (promise: Promise<unknown>) =>
  (await promise.then(
    () => null,
    (error: unknown) => error,
  )) as ServiceError | null;

describeIntegration("project invitations", () => {
  it("stores only the hash, returns the link once and mails the address", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const send = vi.fn(async () => {});
      const created = await createInvitation(
        w.owner.id,
        w.project.cuid,
        { email: "  New.Person@Example.com ", role: "editor" },
        deps(send),
      );

      const token = created.link.slice(`${BASE}/invite/`.length);
      expect(created.link.startsWith(`${BASE}/invite/`)).toBe(true);
      expect(created.mail).toBe("sent");
      expect(created.invitation).toMatchObject({
        email: "new.person@example.com",
        role: "editor",
        status: "pending",
        expiresAt: new Date(
          NOW.getTime() + INVITATION_TTL_DAYS * 86_400_000,
        ).toISOString(),
      });

      const [row] = await db
        .select()
        .from(projectInvitations)
        .where(eq(projectInvitations.projectId, w.project.id));
      expect(row!.tokenSha256).toBe(hashInvitationToken(token));
      expect(JSON.stringify(row)).not.toContain(token);

      expect(send).toHaveBeenCalledTimes(1);
      expect(send).toHaveBeenCalledWith(
        expect.objectContaining({
          template: "ProjectInvitation",
          to: "new.person@example.com",
          locale: "de",
          props: expect.objectContaining({ link: created.link }),
        }),
      );
    });
  });

  it("writes the mail in the language asked for", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const send = vi.fn(async () => {});
      await createInvitation(
        w.owner.id,
        w.project.cuid,
        { email: "a@example.com", role: "viewer", locale: "en" },
        deps(send),
      );
      expect(send).toHaveBeenCalledWith(
        expect.objectContaining({ locale: "en" }),
      );
    });
  });

  it("keeps the invitation when the mail cannot be sent", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const created = await createInvitation(
        w.owner.id,
        w.project.cuid,
        { email: "a@example.com", role: "viewer" },
        deps(
          vi.fn(async () => {
            throw new Error("smtp down");
          }),
        ),
      );
      expect(created.mail).toBe("failed");
      expect(created.link).toContain("/invite/");
      const rows = await db
        .select()
        .from(projectInvitations)
        .where(eq(projectInvitations.projectId, w.project.id));
      expect(rows).toHaveLength(1);
    });
  });

  it("replaces the open invitation of an address when it is invited again", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const first = await createInvitation(
        w.owner.id,
        w.project.cuid,
        { email: "a@example.com", role: "viewer" },
        deps(),
      );
      const second = await createInvitation(
        w.owner.id,
        w.project.cuid,
        { email: "A@example.com", role: "editor" },
        deps(),
      );
      const { invitations } = await listInvitations(
        w.owner.id,
        w.project.cuid,
        NOW,
      );
      const byCuid = new Map(invitations.map((i) => [i.cuid, i.status]));
      expect(byCuid.get(first.invitation.cuid)).toBe("revoked");
      expect(byCuid.get(second.invitation.cuid)).toBe("pending");
    });
  });

  it(`stops at ${INVITATIONS_PER_DAY} invitations a day and starts again the next day`, async () => {
    await withCleanDb(async () => {
      const w = await world();
      for (let i = 0; i < INVITATIONS_PER_DAY; i += 1) {
        await createInvitation(
          w.owner.id,
          w.project.cuid,
          { email: `p${i}@example.com`, role: "viewer" },
          deps(),
        );
      }
      const error = await rejection(
        createInvitation(
          w.owner.id,
          w.project.cuid,
          { email: "one-more@example.com", role: "viewer" },
          deps(),
        ),
      );
      expect(error).toMatchObject({
        statusCode: 429,
        data: { code: "invitation_limit", limit: INVITATIONS_PER_DAY },
      });

      const tomorrow = {
        ...deps(),
        now: () => new Date(NOW.getTime() + 25 * 3_600_000),
      };
      await expect(
        createInvitation(
          w.owner.id,
          w.project.cuid,
          { email: "one-more@example.com", role: "viewer" },
          tomorrow,
        ),
      ).resolves.toBeDefined();
    });
  });

  it("refuses the owner and a member as invitees", async () => {
    await withCleanDb(async () => {
      const w = await world();
      for (const email of [
        "owner@example.com",
        "editor@example.com",
        "VIEWER@example.com",
      ]) {
        const error = await rejection(
          createInvitation(
            w.owner.id,
            w.project.cuid,
            { email, role: "viewer" },
            deps(),
          ),
        );
        expect(error, email).toMatchObject({
          statusCode: 409,
          data: { code: "already_member" },
        });
      }
    });
  });

  it("lets only the owner manage invitations: a member is refused, a stranger sees nothing", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const own = await createInvitation(
        w.owner.id,
        w.project.cuid,
        { email: "a@example.com", role: "viewer" },
        deps(),
      );
      for (const member of [w.editor, w.viewer]) {
        for (const act of [
          () =>
            createInvitation(
              member.id,
              w.project.cuid,
              { email: "b@example.com", role: "viewer" },
              deps(),
            ),
          () => listInvitations(member.id, w.project.cuid),
          () =>
            revokeInvitation(member.id, w.project.cuid, own.invitation.cuid),
        ]) {
          expect(await rejection(act())).toMatchObject({ statusCode: 403 });
        }
      }
      for (const act of [
        () =>
          createInvitation(
            w.stranger.id,
            w.project.cuid,
            { email: "b@example.com", role: "viewer" },
            deps(),
          ),
        () => listInvitations(w.stranger.id, w.project.cuid),
        () =>
          revokeInvitation(w.stranger.id, w.project.cuid, own.invitation.cuid),
      ]) {
        expect(await rejection(act())).toMatchObject({ statusCode: 404 });
      }
      const rows = await db.select().from(projectInvitations);
      expect(rows).toHaveLength(1);
    });
  });

  it("answers 404 and writes nothing while teams are off", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const open = await makeProjectInvitation({
        projectId: w.project.id,
        email: "a@example.com",
      });
      await updateInstanceSettings(w.owner.id, { "teams.enabled": false });
      const send = vi.fn(async () => {});

      for (const act of [
        () =>
          createInvitation(
            w.owner.id,
            w.project.cuid,
            { email: "b@example.com", role: "viewer" },
            deps(send),
          ),
        () => listInvitations(w.owner.id, w.project.cuid),
        () => revokeInvitation(w.owner.id, w.project.cuid, "anything"),
      ]) {
        expect(await rejection(act())).toMatchObject({ statusCode: 404 });
      }
      expect(send).not.toHaveBeenCalled();
      const rows = await db.select().from(projectInvitations);
      expect(rows.map((r) => r.id)).toEqual([open.id]);
      expect(rows[0]!.revokedAt).toBeNull();
    });
  });

  it("lists every invitation with its state, newest first, without a link", async () => {
    await withCleanDb(async () => {
      const w = await world();
      await makeProjectInvitation({
        projectId: w.project.id,
        email: "used@example.com",
        usedAt: new Date(NOW.getTime() - 1000),
      });
      await makeProjectInvitation({
        projectId: w.project.id,
        email: "old@example.com",
        expiresAt: new Date(NOW.getTime() - 1000),
      });
      await makeProjectInvitation({
        projectId: w.project.id,
        email: "gone@example.com",
        revokedAt: new Date(NOW.getTime() - 1000),
      });
      await makeProjectInvitation({
        projectId: w.project.id,
        email: "open@example.com",
      });
      const { invitations } = await listInvitations(
        w.owner.id,
        w.project.cuid,
        NOW,
      );
      expect(invitations.map((i) => [i.email, i.status])).toEqual([
        ["open@example.com", "pending"],
        ["gone@example.com", "revoked"],
        ["old@example.com", "expired"],
        ["used@example.com", "used"],
      ]);
      expect(JSON.stringify(invitations)).not.toMatch(/token|link/i);
    });
  });

  it("revokes an open invitation, again without harm, and refuses a used or unknown one", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const created = await createInvitation(
        w.owner.id,
        w.project.cuid,
        { email: "a@example.com", role: "viewer" },
        deps(),
      );
      const first = await revokeInvitation(
        w.owner.id,
        w.project.cuid,
        created.invitation.cuid,
        NOW,
      );
      expect(first.invitation.status).toBe("revoked");
      const again = await revokeInvitation(
        w.owner.id,
        w.project.cuid,
        created.invitation.cuid,
        new Date(NOW.getTime() + 1000),
      );
      expect(again.invitation.revokedAt).toBe(first.invitation.revokedAt);

      const used = await makeProjectInvitation({
        projectId: w.project.id,
        email: "u@example.com",
        usedAt: NOW,
      });
      const [usedRow] = await db
        .select()
        .from(projectInvitations)
        .where(eq(projectInvitations.id, used.id));
      expect(
        await rejection(
          revokeInvitation(w.owner.id, w.project.cuid, usedRow!.cuid),
        ),
      ).toMatchObject({ statusCode: 409, data: { code: "invitation_used" } });
      expect(
        await rejection(
          revokeInvitation(w.owner.id, w.project.cuid, "no-such-invitation"),
        ),
      ).toMatchObject({ statusCode: 404 });
    });
  });

  it("does not touch the invitations of another project", async () => {
    await withCleanDb(async () => {
      const w = await world();
      const other = await makeProject({ userId: w.owner.id, cuid: "other" });
      const foreign = await makeProjectInvitation({
        projectId: other.id,
        email: "a@example.com",
      });
      const [row] = await db
        .select()
        .from(projectInvitations)
        .where(eq(projectInvitations.id, foreign.id));
      expect(
        await rejection(
          revokeInvitation(w.owner.id, w.project.cuid, row!.cuid),
        ),
      ).toMatchObject({ statusCode: 404 });
      const members = await db.select().from(projectMembers);
      expect(members).toHaveLength(2);
    });
  });
});
