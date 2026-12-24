import { eq } from "drizzle-orm";
import { beforeAll, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { accountInvitations, user } from "#server/db/schema.postgres";
import {
  callEndpoint,
  callEndpointWithResponse,
  installNitroGlobals,
} from "#server/test/endpoint";
import { makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import type {
  AccountInvitationListResponse,
  CreateAccountInvitationResponse,
} from "~~/shared/types/account-invitation";
import { INVITATION_SERP_DEPTH } from "~~/shared/utils/serp-depth";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

async function mockSession(id: string | null, role: "admin" | "user") {
  const { auth } = (await import("#server/utils/auth")) as unknown as {
    auth: { api: { getSession: ReturnType<typeof vi.fn> } };
  };
  auth.api.getSession.mockResolvedValue(
    id ? { session: { id: "s" }, user: { id, role } } : null,
  );
}

async function world() {
  await makeUser({ id: "admin-1", email: "admin@example.com" });
  await mockSession("admin-1", "admin");
}

describeIntegration("account invitation routes", () => {
  let list: typeof import("#server/api/admin/invitations/index.get").default;
  let create: typeof import("#server/api/admin/invitations/index.post").default;
  let revoke: typeof import("#server/api/admin/invitations/[cuid]/revoke.post").default;
  let patchSettings: typeof import("#server/api/admin/settings.patch").default;
  let registration: typeof import("#server/api/registration.get").default;

  beforeAll(async () => {
    list = (await import("#server/api/admin/invitations/index.get")).default;
    create = (await import("#server/api/admin/invitations/index.post")).default;
    revoke = (await import("#server/api/admin/invitations/[cuid]/revoke.post"))
      .default;
    patchSettings = (await import("#server/api/admin/settings.patch")).default;
    registration = (await import("#server/api/registration.get")).default;
  });

  const add = (body: unknown) =>
    callEndpoint<CreateAccountInvitationResponse>(create, { body });
  const all = async () =>
    (await callEndpoint<AccountInvitationListResponse>(list)).invitations;
  const end = (cuid: string) =>
    callEndpoint(revoke, { method: "POST", params: { cuid } });

  it("creates with defaults and hands the link out once", async () => {
    await withCleanDb(async () => {
      await world();
      const answer =
        await callEndpointWithResponse<CreateAccountInvitationResponse>(
          create,
          { body: { note: "  Jana  " } },
        );
      expect(answer.headers["cache-control"]).toBe("no-store");
      const { invitation, url } = answer.body;
      expect(url).toMatch(/\/register#invite=[\w-]{43}$/);
      expect(invitation).toMatchObject({
        note: "Jana",
        weeklyMeasurements: 70,
        monthlySpendUsd: 1,
        serpDepth: INVITATION_SERP_DEPTH,
        status: "open",
        account: null,
      });
      expect(
        Date.parse(invitation.expiresAt) - Date.parse(invitation.createdAt),
      ).toBeGreaterThan(13.9 * 24 * 60 * 60 * 1000);
      const token = url.split("=")[1]!;
      expect(JSON.stringify(await all())).not.toContain(token);
      expect(
        JSON.stringify(await db.select().from(accountInvitations)),
      ).not.toContain(token);
    });
  });

  it("refuses invalid bodies", async () => {
    await withCleanDb(async () => {
      await world();
      for (const body of [
        {},
        { note: "   " },
        { note: "x".repeat(201) },
        { note: "a", weeklyMeasurements: -1 },
        { note: "a", weeklyMeasurements: 1.5 },
        { note: "a", weeklyMeasurements: 1_000_001 },
        { note: "a", monthlySpendUsd: -0.01 },
        { note: "a", monthlySpendUsd: 1.001 },
        { note: "a", monthlySpendUsd: 1_000_001 },
        { note: "a", expiresAt: "2030-01-01" },
        { note: "a", serpDepth: 0 },
        { note: "a", serpDepth: 25 },
        { note: "a", serpDepth: 110 },
        { note: "a", serpDepth: null },
      ]) {
        await expect(add(body)).rejects.toMatchObject({ statusCode: 400 });
      }
      expect(await all()).toEqual([]);
    });
  });

  it("keeps the chosen depth", async () => {
    await withCleanDb(async () => {
      await world();
      const { invitation } = await add({ note: "a", serpDepth: 100 });
      expect(invitation.serpDepth).toBe(100);
      expect(await all()).toMatchObject([{ serpDepth: 100 }]);
    });
  });

  it("shows status and account, newest first", async () => {
    await withCleanDb(async () => {
      await world();
      await makeUser({ id: "joined", email: "joined@example.com" });
      const first = (await add({ note: "first" })).invitation;
      const second = (await add({ note: "second" })).invitation;
      await db
        .update(accountInvitations)
        .set({ usedAt: new Date(), usedBy: "joined" })
        .where(eq(accountInvitations.cuid, first.cuid));
      await db
        .update(accountInvitations)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(accountInvitations.cuid, second.cuid));

      expect(await all()).toMatchObject([
        { note: "second", status: "expired" },
        {
          note: "first",
          status: "used",
          account: { id: "joined", email: "joined@example.com" },
        },
      ]);
      await db.delete(user).where(eq(user.id, "joined"));
      expect((await all())[1]).toMatchObject({
        status: "used",
        account: null,
      });
    });
  });

  it("revokes once, answers 404 and 409", async () => {
    await withCleanDb(async () => {
      await world();
      const { cuid } = (await add({ note: "a" })).invitation;
      const revoked = await end(cuid);
      expect(revoked).toMatchObject({ invitation: { status: "revoked" } });
      expect(await end(cuid)).toEqual(revoked);
      await expect(end("nothing")).rejects.toMatchObject({ statusCode: 404 });

      const used = (await add({ note: "b" })).invitation;
      await db
        .update(accountInvitations)
        .set({ usedAt: new Date() })
        .where(eq(accountInvitations.cuid, used.cuid));
      await expect(end(used.cuid)).rejects.toMatchObject({
        statusCode: 409,
        data: { code: "invitation_used" },
      });
    });
  });

  it("refuses strangers and non-admins", async () => {
    await withCleanDb(async () => {
      await world();
      for (const [id, status] of [
        [null, 401],
        ["admin-1", 403],
      ] as const) {
        await mockSession(id, "user");
        for (const call of [
          () => all(),
          () => add({ note: "a" }),
          () => end("x"),
        ]) {
          await expect(call()).rejects.toMatchObject({ statusCode: status });
        }
      }
      expect(await db.select().from(accountInvitations)).toEqual([]);
    });
  });

  it("tells the sign-up form whether an invitation is needed", async () => {
    await withCleanDb(async () => {
      expect(await callEndpoint(registration)).toEqual({
        inviteRequired: false,
      });
      await world();
      expect(await callEndpoint(registration)).toEqual({
        inviteRequired: true,
      });
      await callEndpoint(patchSettings, {
        method: "PATCH",
        body: { "registration.inviteOnly": false },
      });
      expect(await callEndpoint(registration)).toEqual({
        inviteRequired: false,
      });
    });
  });
});
