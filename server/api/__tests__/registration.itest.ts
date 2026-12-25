/*
 * Registration by invitation through the real Better Auth instance and a real
 * database: who gets an account, and what is left behind when somebody does not.
 */
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

import { db, runInTransaction } from "#server/db";
import {
  account,
  accountInvitations,
  accountQuotas,
  projectInvitations,
  user,
} from "#server/db/schema.postgres";
import { createAccountInvitation } from "#server/services/admin/account-invitations";
import {
  admitRegistration,
  completeRegistration,
  CLAIM_LEASE_MS,
  releaseAdmission,
} from "#server/services/auth/registration";
import { updateInstanceSettings } from "#server/services/settings/instance-settings";
import { hashSecretToken } from "#server/services/token";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { captureLogs } from "#server/test/log-capture";

const fake = vi.hoisted(() => ({
  quotaFails: false,
  sendEmail: vi.fn(async () => {}),
}));

vi.mock("#server/emails/send", () => ({ sendEmail: fake.sendEmail }));
vi.mock("#server/repositories/account-quota.repo", async (importOriginal) => {
  const original =
    await importOriginal<
      typeof import("#server/repositories/account-quota.repo")
    >();
  return {
    ...original,
    insertForNewAccount: async (
      values: Parameters<typeof original.insertForNewAccount>[0],
    ) => {
      if (fake.quotaFails) throw new Error("quota insert failed");
      return original.insertForNewAccount(values);
    },
  };
});

const ORIGIN = (process.env.BETTER_AUTH_URL ?? "http://localhost:9999").replace(
  /\/+$/,
  "",
);
const ADMIN = "invite-admin";

describeIntegration("registration by invitation", () => {
  let auth: typeof import("#server/utils/auth").auth;

  beforeAll(async () => {
    auth = (await import("#server/utils/auth")).auth;
  });

  const options = async () => (await auth.$context).options;

  beforeEach(async () => {
    fake.quotaFails = false;
    fake.sendEmail.mockClear();
    const current = await options();
    current.emailAndPassword!.requireEmailVerification = false;
    current.emailVerification!.sendOnSignUp = false;
  });
  afterEach(() => vi.restoreAllMocks());

  const withAdmin = (fn: () => Promise<void>) =>
    withCleanDb(async () => {
      await makeUser({ id: ADMIN, email: "admin@example.com" });
      await fn();
    });

  const invite = async (limits = { weeklyMeasurements: 33 }) => {
    const { url, invitation } = await createAccountInvitation(ADMIN, {
      note: "Jana",
      monthlySpendUsd: 2.5,
      serpDepth: 50,
      ...limits,
    });
    return { token: url.split("#invite=")[1]!, cuid: invitation.cuid };
  };

  async function signUp(body: Record<string, unknown> = {}) {
    const response = await auth.handler(
      new Request(`${ORIGIN}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: ORIGIN },
        body: JSON.stringify({
          name: "Jana",
          email: "jana@example.com",
          password: "long-enough-password",
          ...body,
        }),
      }),
    );
    const text = await response.text();
    return {
      status: response.status,
      body: text ? (JSON.parse(text) as Record<string, unknown>) : {},
    };
  }

  const userByEmail = async (email: string) =>
    (await db.select().from(user).where(eq(user.email, email)))[0];
  const userCount = async () => (await db.select().from(user)).length;
  const row = async (cuid: string) =>
    (
      await db
        .select()
        .from(accountInvitations)
        .where(eq(accountInvitations.cuid, cuid))
    )[0]!;

  const expectRefused = (result: Awaited<ReturnType<typeof signUp>>) => {
    expect(result.status).toBe(422);
    expect(result.body.code).toBe("INVITATION_REQUIRED");
  };

  it("refuses without a token, alike for known and unknown addresses", async () => {
    await withAdmin(async () => {
      const unknown = await signUp();
      const known = await signUp({ email: "admin@example.com" });
      expectRefused(unknown);
      expect(known).toEqual(unknown);
      expect(await userCount()).toBe(1);
    });
  });

  it("answers expired, used, revoked and garbage tokens alike", async () => {
    await withAdmin(async () => {
      const expired = await invite();
      await db
        .update(accountInvitations)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(accountInvitations.cuid, expired.cuid));
      const revoked = await invite();
      await db
        .update(accountInvitations)
        .set({ revokedAt: new Date() })
        .where(eq(accountInvitations.cuid, revoked.cuid));
      const used = await invite();
      expect((await signUp({ invitationToken: used.token })).status).toBe(200);

      const answers = [];
      for (const invitationToken of [
        expired.token,
        revoked.token,
        used.token,
        "x".repeat(43),
        "abc",
      ]) {
        const answer = await signUp({
          email: "other@example.com",
          invitationToken,
        });
        expectRefused(answer);
        answers.push(answer);
      }
      expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1);
      expect(await userCount()).toBe(2);
    });
  });

  it("creates the account with the invitation's quota and redeems it", async () => {
    await withAdmin(async () => {
      const { token, cuid } = await invite();
      expect((await signUp({ invitationToken: token })).status).toBe(200);
      const created = (await userByEmail("jana@example.com"))!;
      expect(await row(cuid)).toMatchObject({
        usedBy: created.id,
        tokenSha256: hashSecretToken(token),
      });
      expect((await row(cuid)).usedAt).not.toBeNull();
      expect(await db.select().from(accountQuotas)).toMatchObject([
        {
          userId: created.id,
          weeklyMeasurements: 33,
          monthlySpendUsd: 2.5,
          serpDepth: 50,
          updatedBy: ADMIN,
        },
      ]);
    });
  });

  it("leaves the depth open for an invitation from before it existed", async () => {
    await withAdmin(async () => {
      const { token, cuid } = await invite();
      await db
        .update(accountInvitations)
        .set({ serpDepth: null })
        .where(eq(accountInvitations.cuid, cuid));
      expect((await signUp({ invitationToken: token })).status).toBe(200);
      expect(await db.select().from(accountQuotas)).toMatchObject([
        { weeklyMeasurements: 33, serpDepth: null },
      ]);
    });
  });

  it("gives two parallel redemptions exactly one account", async () => {
    await withAdmin(async () => {
      const { token } = await invite();
      const answers = await Promise.all([
        signUp({ email: "a@example.com", invitationToken: token }),
        signUp({ email: "b@example.com", invitationToken: token }),
      ]);
      expect(answers.map((a) => a.status).sort()).toEqual([200, 422]);
      expect(await userCount()).toBe(2);
      expect(await db.select().from(accountQuotas)).toHaveLength(1);
    });
  });

  it("does not let a claim that was taken over redeem", async () => {
    await withAdmin(async () => {
      const { token, cuid } = await invite();
      const start = new Date();
      const slow = (await admitRegistration(token, start))!;
      expect(await admitRegistration(token, start)).toBeNull();
      const later = new Date(start.getTime() + CLAIM_LEASE_MS + 1);
      expect(await admitRegistration(token, later)).toMatchObject({
        kind: "invitation",
      });

      await expect(
        runInTransaction(async () => {
          await db.insert(user).values({
            id: "slow",
            name: "Slow",
            email: "slow@example.com",
            emailVerified: false,
          });
          await completeRegistration(slow, "slow");
        }),
      ).rejects.toThrow("Registration refused");
      expect(await userByEmail("slow@example.com")).toBeUndefined();
      /* Releasing the old claim leaves the new one alone. */
      await releaseAdmission(slow);
      expect((await row(cuid)).claimedAt).toEqual(later);
      expect((await row(cuid)).usedAt).toBeNull();
    });
  });

  it("keeps the invitation after a failed registration", async () => {
    await withAdmin(async () => {
      const { token, cuid } = await invite();
      const short = await signUp({
        invitationToken: token,
        password: "short",
      });
      expect(short.status).toBe(400);
      expect((await row(cuid)).claimedAt).toBeNull();
      expect((await signUp({ invitationToken: token })).status).toBe(200);
    });
  });

  it.each([false, true])(
    "releases for an existing address (verification %s)",
    async (verification) => {
      await withAdmin(async () => {
        (await options()).emailAndPassword!.requireEmailVerification =
          verification;
        const { token, cuid } = await invite();
        const answer = await signUp({
          email: "admin@example.com",
          invitationToken: token,
        });
        expect(answer.status).toBe(verification ? 200 : 422);
        expect(await row(cuid)).toMatchObject({
          claimedAt: null,
          usedAt: null,
        });
        expect(await userCount()).toBe(1);
      });
    },
  );

  it("sends the verification mail after the account is committed", async () => {
    await withAdmin(async () => {
      const current = await options();
      current.emailAndPassword!.requireEmailVerification = true;
      current.emailVerification!.sendOnSignUp = true;
      const { token } = await invite();
      expect((await signUp({ invitationToken: token })).status).toBe(200);
      expect(fake.sendEmail).toHaveBeenCalledOnce();

      fake.sendEmail.mockClear();
      fake.quotaFails = true;
      const next = await invite();
      await signUp({
        email: "next@example.com",
        invitationToken: next.token,
      });
      expect(fake.sendEmail).not.toHaveBeenCalled();
    });
  });

  it("leaves nothing behind when the quota cannot be written", async () => {
    await withAdmin(async () => {
      const { token, cuid } = await invite();
      fake.quotaFails = true;
      const answer = await signUp({ invitationToken: token });
      expect(answer.status).toBe(500);
      expect(answer.body.code).toBe("REGISTRATION_FAILED");
      expect(await userCount()).toBe(1);
      expect(await db.select().from(account)).toEqual([]);
      expect(await row(cuid)).toMatchObject({
        claimedAt: null,
        usedAt: null,
        usedBy: null,
      });

      fake.quotaFails = false;
      expect((await signUp({ invitationToken: token })).status).toBe(200);
    });
  });

  it("needs no invitation for the first account, and refuses the second", async () => {
    await withCleanDb(async () => {
      expect((await signUp()).status).toBe(200);
      expect((await userByEmail("jana@example.com"))!.role).toBe("admin");
      expectRefused(await signUp({ email: "second@example.com" }));
      expect(await db.select().from(accountQuotas)).toEqual([]);
    });
  });

  it("lets only one of two first accounts through", async () => {
    await withCleanDb(async () => {
      const answers = await Promise.all([
        signUp({ email: "a@example.com" }),
        signUp({ email: "b@example.com" }),
      ]);
      expect(answers.map((a) => a.status).sort()).toEqual([200, 422]);
      expect(await userCount()).toBe(1);
    });
  });

  it("is open when switched off, and still gives an invited account its quota", async () => {
    await withAdmin(async () => {
      await updateInstanceSettings(ADMIN, {
        "registration.inviteOnly": false,
      });
      expect((await signUp({ email: "open@example.com" })).status).toBe(200);
      expect(await db.select().from(accountQuotas)).toEqual([]);
      const { token } = await invite();
      expect((await signUp({ invitationToken: token })).status).toBe(200);
      expect(await db.select().from(accountQuotas)).toMatchObject([
        { weeklyMeasurements: 33 },
      ]);
    });
  });

  it("does not take a project invitation for an account invitation", async () => {
    await withAdmin(async () => {
      const project = await makeProject({ userId: ADMIN });
      await db.insert(projectInvitations).values({
        projectId: project.id,
        email: "jana@example.com",
        role: "viewer",
        tokenSha256: hashSecretToken("p".repeat(43)),
        expiresAt: new Date(Date.now() + 60_000),
        invitedBy: ADMIN,
      });
      /* What /invite/[token] sends. */
      const asInvitePage = {
        locale: "de",
        callbackURL: `/invite/${"p".repeat(43)}`,
      };
      expectRefused(await signUp(asInvitePage));
      const { token } = await invite();
      expect(
        (await signUp({ ...asInvitePage, invitationToken: token })).status,
      ).toBe(200);
    });
  });

  it("writes the token to no log and no console", async () => {
    await withAdmin(async () => {
      const logs = captureLogs();
      const printed: unknown[] = [];
      for (const method of ["log", "info", "warn", "error", "debug"] as const) {
        vi.spyOn(console, method).mockImplementation((...args) => {
          printed.push(args);
        });
      }
      try {
        const { token } = await invite();
        await signUp({ invitationToken: token, password: "short" });
        await signUp({
          email: "admin@example.com",
          invitationToken: token,
        });
        fake.quotaFails = true;
        await signUp({ invitationToken: token });
        fake.quotaFails = false;
        await signUp({ invitationToken: token });
        await signUp({
          email: "late@example.com",
          invitationToken: token,
        });
        expect(JSON.stringify([logs.lines, printed])).not.toContain(token);
      } finally {
        logs.restore();
      }
    });
  });

  it("lets the accounts an invitation points to be deleted", async () => {
    await withAdmin(async () => {
      const { token, cuid } = await invite();
      await signUp({ invitationToken: token });
      await db.delete(user).where(eq(user.email, "jana@example.com"));
      expect((await row(cuid)).usedBy).toBeNull();
      expect((await row(cuid)).usedAt).not.toBeNull();
      await db.delete(user).where(eq(user.id, ADMIN));
      expect((await row(cuid)).createdBy).toBeNull();
    });
  });

  it("refuses a user created past the sign-up", async () => {
    await withAdmin(async () => {
      const { internalAdapter } = await auth.$context;
      await expect(
        internalAdapter.createUser(
          { email: "x@example.com", name: "x", emailVerified: false },
          { method: "test" },
        ),
      ).rejects.toMatchObject({ body: { code: "INVITATION_REQUIRED" } });
      expect(await userCount()).toBe(1);
    });
  });
});
