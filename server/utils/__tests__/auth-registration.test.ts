/*
 * The registration hooks on a real Better Auth with an in-memory adapter: the
 * admission reaches the database hooks, refusals look alike, and a claim is
 * given back. The SQL itself is covered by the integration test.
 */
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { hashSecretToken, newSecretToken } from "#server/services/token";
import {
  afterSignUp,
  beforeAccountCreate,
  beforeSignUp,
  beforeUserCreate,
  beforeUserUpdate,
} from "#server/utils/auth-registration";

type Invitation = {
  id: number;
  sha256: string;
  claimedAt: Date | null;
  usedBy: string | null;
};

const state = vi.hoisted(() => ({
  db: { user: [], session: [], account: [], verification: [] } as Record<
    string,
    Record<string, unknown>[]
  >,
  inviteOnly: true,
  invitations: [] as Invitation[],
  quotas: [] as Record<string, unknown>[],
  quotaFails: false,
  /* The memory adapter writes a transaction to a copy the fake cannot see. */
  uncommitted: 0,
}));

vi.mock("#server/repositories/user.repo", () => ({
  countAll: async () => state.db.user!.length + state.uncommitted,
}));
vi.mock("#server/infra/logger", () => ({
  componentLogger: () => ({ error: () => {} }),
}));
vi.mock("#server/services/settings/instance-settings", () => ({
  getInstanceSetting: async () => state.inviteOnly,
}));
vi.mock("#server/repositories/registration-lock.repo", () => ({
  lockFirstAccount: async () => {},
}));
vi.mock("#server/repositories/account-quota.repo", () => ({
  insertForNewAccount: async (values: Record<string, unknown>) => {
    if (state.quotaFails) throw new Error("insert failed");
    state.quotas.push(values);
  },
}));
vi.mock("#server/repositories/account-invitation.repo", () => ({
  claim: async (sha256: string, now: Date) => {
    const row = state.invitations.find(
      (item) => item.sha256 === sha256 && !item.usedBy && !item.claimedAt,
    );
    if (!row) return null;
    row.claimedAt = now;
    return { id: row.id, claimedAt: now };
  },
  redeem: async (id: number, claimedAt: Date, userId: string) => {
    const row = state.invitations.find(
      (item) => item.id === id && item.claimedAt === claimedAt && !item.usedBy,
    );
    if (!row) return null;
    row.usedBy = userId;
    return { weeklyMeasurements: 5, monthlySpendUsd: 2, createdBy: "admin" };
  },
  release: async (id: number, claimedAt: Date) => {
    const row = state.invitations.find(
      (item) => item.id === id && item.claimedAt === claimedAt && !item.usedBy,
    );
    if (row) row.claimedAt = null;
  },
}));

const ORIGIN = "http://localhost:9999";

const auth = betterAuth({
  baseURL: ORIGIN,
  secret: "test-secret-test-secret-test-secret",
  database: memoryAdapter(state.db),
  emailAndPassword: { enabled: true },
  hooks: { before: beforeSignUp, after: afterSignUp },
  databaseHooks: {
    user: {
      create: {
        before: async (user, context) => {
          await beforeUserCreate(user, context);
          state.uncommitted = 1;
        },
      },
    },
    account: { create: { before: beforeAccountCreate } },
  },
  logger: { disabled: true },
});

function invite(): string {
  const { token, sha256 } = newSecretToken();
  state.invitations.push({
    id: state.invitations.length + 1,
    sha256,
    claimedAt: null,
    usedBy: null,
  });
  return token;
}

const invitationOf = (token: string) =>
  state.invitations.find((item) => item.sha256 === hashSecretToken(token))!;

async function signUp(body: Record<string, unknown>) {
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
  state.uncommitted = 0;
  return { status: response.status, body: await response.json() };
}

const emails = () => state.db.user!.map((row) => row.email);

async function requireVerification(on: boolean) {
  const options = (await auth.$context).options.emailAndPassword as {
    requireEmailVerification?: boolean;
  };
  options.requireEmailVerification = on;
}

beforeEach(async () => {
  for (const rows of Object.values(state.db)) rows.length = 0;
  state.invitations.length = 0;
  state.quotas.length = 0;
  state.inviteOnly = true;
  state.quotaFails = false;
  state.uncommitted = 0;
  await requireVerification(false);
  state.db.user!.push({
    id: "admin",
    name: "Admin",
    email: "admin@example.com",
    emailVerified: true,
  });
});

describe("registration hooks", () => {
  it("lets the first account in without an invitation", async () => {
    state.db.user!.length = 0;
    expect((await signUp({})).status).toBe(200);
    expect(state.quotas).toEqual([]);
  });

  it("refuses alike for a known and an unknown address", async () => {
    const unknown = await signUp({});
    const known = await signUp({ email: "admin@example.com" });
    const garbage = await signUp({ invitationToken: "x".repeat(43) });
    expect(unknown.status).toBe(422);
    expect(unknown.body.code).toBe("INVITATION_REQUIRED");
    expect(known).toEqual(unknown);
    expect(garbage).toEqual(unknown);
    expect(emails()).toEqual(["admin@example.com"]);
  });

  it("redeems the invitation and writes its quota", async () => {
    const token = invite();
    expect((await signUp({ invitationToken: token })).status).toBe(200);
    const created = state.db.user!.find((r) => r.email === "jana@example.com");
    expect(invitationOf(token).usedBy).toBe(created!.id);
    expect(state.quotas).toEqual([
      {
        userId: created!.id,
        weeklyMeasurements: 5,
        monthlySpendUsd: 2,
        updatedBy: "admin",
      },
    ]);
  });

  it("gives the claim back after a failed validation", async () => {
    const token = invite();
    const refused = await signUp({ invitationToken: token, password: "short" });
    expect(refused.status).toBe(400);
    expect(invitationOf(token).claimedAt).toBeNull();
    expect((await signUp({ invitationToken: token })).status).toBe(200);
  });

  it.each([false, true])(
    "gives it back for a known address (verification %s)",
    async (verification) => {
      await requireVerification(verification);
      const token = invite();
      const response = await signUp({
        email: "admin@example.com",
        invitationToken: token,
      });
      expect(response.status).toBe(verification ? 200 : 422);
      expect(invitationOf(token)).toMatchObject({
        claimedAt: null,
        usedBy: null,
      });
    },
  );

  it("answers a broken quota write with its own code and releases", async () => {
    state.quotaFails = true;
    const token = invite();
    /* The fake redeem has no rollback: the invitation stays used here. */
    const response = await signUp({ invitationToken: token });
    expect(response.status).toBe(500);
    expect(response.body.code).toBe("REGISTRATION_FAILED");
    expect(emails()).toEqual(["admin@example.com"]);
    expect(state.db.account).toEqual([]);
  });

  it("needs no invitation while the setting is off", async () => {
    state.inviteOnly = false;
    expect((await signUp({})).status).toBe(200);
    expect(state.quotas).toEqual([]);
  });

  it("refuses a user created without any admission", async () => {
    const { internalAdapter } = await auth.$context;
    await expect(
      internalAdapter.createUser(
        { email: "x@example.com", name: "x", emailVerified: false },
        { method: "test" },
      ),
    ).rejects.toMatchObject({ body: { code: "INVITATION_REQUIRED" } });
    expect(emails()).toEqual(["admin@example.com"]);
  });

  it("normalizes arbitrary user.locale values on create and update", async () => {
    state.inviteOnly = false;
    const created = await beforeUserCreate(
      { email: "u@example.com", locale: 'fr"><script>' },
      {},
    );
    expect(created).toEqual({
      data: { email: "u@example.com", locale: "en" },
    });

    const createdDe = await beforeUserCreate(
      { email: "u@example.com", locale: "de" },
      {},
    );
    expect(createdDe).toEqual({
      data: { email: "u@example.com", locale: "de" },
    });

    const updated = await beforeUserUpdate({ locale: "__proto__" });
    expect(updated).toEqual({ data: { locale: "en" } });

    const updatedNoLocale = await beforeUserUpdate({ name: "Alice" });
    expect(updatedNoLocale).toBeUndefined();
  });
});
