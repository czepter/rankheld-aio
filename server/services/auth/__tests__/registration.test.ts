import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  admitRegistration,
  completeRegistration,
  isInvitationRequired,
  RegistrationRefusedError,
} from "#server/services/auth/registration";
import { hashSecretToken, newSecretToken } from "#server/services/token";

const fake = vi.hoisted(() => ({
  users: 1,
  inviteOnly: true,
  claim: vi.fn(),
  redeem: vi.fn(),
  insert: vi.fn(),
  lock: vi.fn(),
}));

vi.mock("#server/repositories/user.repo", () => ({
  countAll: async () => fake.users,
}));
vi.mock("#server/services/settings/instance-settings", () => ({
  getInstanceSetting: async () => fake.inviteOnly,
}));
vi.mock("#server/repositories/account-invitation.repo", () => ({
  claim: fake.claim,
  redeem: fake.redeem,
  release: vi.fn(),
}));
vi.mock("#server/repositories/account-quota.repo", () => ({
  insertForNewAccount: fake.insert,
}));
vi.mock("#server/repositories/registration-lock.repo", () => ({
  lockFirstAccount: fake.lock,
}));

const NOW = new Date("2026-12-23T12:00:00.000Z");

beforeEach(() => {
  fake.users = 1;
  fake.inviteOnly = true;
  vi.resetAllMocks();
});

describe("admitRegistration", () => {
  it("claims with a lease of one minute and the hash of the token", async () => {
    const { token } = newSecretToken();
    fake.claim.mockResolvedValue({ id: 3, claimedAt: NOW });
    expect(await admitRegistration(token, NOW)).toEqual({
      kind: "invitation",
      id: 3,
      claimedAt: NOW,
    });
    expect(fake.claim).toHaveBeenCalledWith(
      hashSecretToken(token),
      NOW,
      new Date("2026-12-23T11:59:00.000Z"),
    );
  });

  it("does not look up what cannot be a token", async () => {
    for (const token of [undefined, 5, "short", "x".repeat(44)]) {
      expect(await admitRegistration(token, NOW)).toBeNull();
    }
    expect(fake.claim).not.toHaveBeenCalled();
  });

  it("is open for a bad token while no invitation is needed", async () => {
    fake.inviteOnly = false;
    fake.claim.mockResolvedValue(null);
    expect(await admitRegistration(newSecretToken().token, NOW)).toEqual({
      kind: "open",
    });
  });

  it("takes no claim for the first account", async () => {
    fake.users = 0;
    expect(await admitRegistration(newSecretToken().token, NOW)).toEqual({
      kind: "firstAccount",
    });
    expect(fake.claim).not.toHaveBeenCalled();
    expect(await isInvitationRequired()).toBe(false);
  });
});

describe("completeRegistration", () => {
  it("refuses a claim that was taken over", async () => {
    fake.redeem.mockResolvedValue(null);
    await expect(
      completeRegistration(
        { kind: "invitation", id: 1, claimedAt: NOW },
        "u",
        NOW,
      ),
    ).rejects.toBeInstanceOf(RegistrationRefusedError);
    expect(fake.insert).not.toHaveBeenCalled();
  });

  it("lets only one first account through", async () => {
    fake.users = 2;
    await expect(
      completeRegistration({ kind: "firstAccount" }, "u"),
    ).rejects.toBeInstanceOf(RegistrationRefusedError);
    expect(fake.lock).toHaveBeenCalled();
  });
});
