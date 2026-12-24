/**
 * Who may create an account (ADR-014). A sign-up is admitted before Better Auth
 * starts, completed inside its transaction and released if it did not succeed.
 */
import * as invitationRepo from "#server/repositories/account-invitation.repo";
import * as quotaRepo from "#server/repositories/account-quota.repo";
import * as lockRepo from "#server/repositories/registration-lock.repo";
import * as userRepo from "#server/repositories/user.repo";
import { ServiceError } from "#server/services/errors";
import { getInstanceSetting } from "#server/services/settings/instance-settings";
import { hashSecretToken, isSecretToken } from "#server/services/token";

/** How long a running sign-up keeps an invitation to itself. */
export const CLAIM_LEASE_MS = 60_000;

export type RegistrationAdmission =
  | { kind: "invitation"; id: number; claimedAt: Date }
  | { kind: "firstAccount" }
  | { kind: "open" };

/** The admission no longer holds; the sign-up must be rolled back. */
export class RegistrationRefusedError extends ServiceError {
  constructor() {
    super(422, "Registration refused");
    this.name = "RegistrationRefusedError";
  }
}

const settingOn = () => getInstanceSetting("registration.inviteOnly");

/** Null means refused. A valid invitation counts even while none is needed. */
export async function admitRegistration(
  token: unknown,
  now: Date = new Date(),
): Promise<RegistrationAdmission | null> {
  if ((await userRepo.countAll()) === 0) return { kind: "firstAccount" };
  if (typeof token === "string" && isSecretToken(token)) {
    const claimed = await invitationRepo.claim(
      hashSecretToken(token),
      now,
      new Date(now.getTime() - CLAIM_LEASE_MS),
    );
    if (claimed) return { kind: "invitation", ...claimed };
  }
  return (await settingOn()) ? null : { kind: "open" };
}

export async function releaseAdmission(
  admission: RegistrationAdmission,
): Promise<void> {
  if (admission.kind !== "invitation") return;
  await invitationRepo.release(admission.id, admission.claimedAt);
}

/** Runs inside the sign-up transaction, after the user row exists. */
export async function completeRegistration(
  admission: RegistrationAdmission,
  userId: string,
  now: Date = new Date(),
): Promise<void> {
  if (admission.kind === "invitation") {
    const redeemed = await invitationRepo.redeem(
      admission.id,
      admission.claimedAt,
      userId,
      now,
    );
    if (!redeemed) throw new RegistrationRefusedError();
    await quotaRepo.insertForNewAccount({
      userId,
      weeklyMeasurements: redeemed.weeklyMeasurements,
      monthlySpendUsd: redeemed.monthlySpendUsd,
      serpDepth: redeemed.serpDepth,
      updatedBy: redeemed.createdBy,
    });
    return;
  }
  if (admission.kind === "firstAccount" && (await settingOn())) {
    await lockRepo.lockFirstAccount();
    if ((await userRepo.countAll()) !== 1) throw new RegistrationRefusedError();
  }
}

/** Whether a new account needs an invitation right now. */
export async function isInvitationRequired(): Promise<boolean> {
  return (await settingOn()) && (await userRepo.countAll()) > 0;
}
