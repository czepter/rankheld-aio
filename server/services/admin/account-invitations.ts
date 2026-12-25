/**
 * The operator's side of account invitations: list, create, revoke. The route
 * checks the admin role.
 */
import * as invitationRepo from "#server/repositories/account-invitation.repo";
import type { AccountInvitationWithUser } from "#server/repositories/account-invitation.repo";
import { ServiceError } from "#server/services/errors";
import { newSecretToken } from "#server/services/token";
import type {
  AccountInvitation,
  AccountInvitationListResponse,
  AccountInvitationStatus,
  CreateAccountInvitationResponse,
} from "~~/shared/types/account-invitation";

export const INVITATION_VALID_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

export function accountInvitationStatus(
  row: { usedAt: Date | null; revokedAt: Date | null; expiresAt: Date },
  now: Date,
): AccountInvitationStatus {
  if (row.usedAt) return "used";
  if (row.revokedAt) return "revoked";
  return row.expiresAt.getTime() <= now.getTime() ? "expired" : "open";
}

function toInvitation(
  { invitation, usedByName, usedByEmail }: AccountInvitationWithUser,
  now: Date,
): AccountInvitation {
  return {
    cuid: invitation.cuid,
    note: invitation.note,
    weeklyMeasurements: invitation.weeklyMeasurements,
    monthlySpendUsd: invitation.monthlySpendUsd,
    serpDepth: invitation.serpDepth,
    status: accountInvitationStatus(invitation, now),
    createdAt: invitation.createdAt.toISOString(),
    expiresAt: invitation.expiresAt.toISOString(),
    usedAt: invitation.usedAt?.toISOString() ?? null,
    revokedAt: invitation.revokedAt?.toISOString() ?? null,
    account:
      invitation.usedBy && usedByEmail !== null
        ? { id: invitation.usedBy, name: usedByName!, email: usedByEmail }
        : null,
  };
}

export async function listAccountInvitations(
  now: Date = new Date(),
): Promise<AccountInvitationListResponse> {
  const rows = await invitationRepo.listAll();
  return { invitations: rows.map((row) => toInvitation(row, now)) };
}

/* In the fragment, which no server or proxy gets to see. */
function invitationUrl(baseUrl: string | undefined, token: string): string {
  const base = (
    baseUrl ??
    process.env.BETTER_AUTH_URL ??
    "http://localhost:9999"
  ).replace(/\/+$/, "");
  return `${base}/register#invite=${token}`;
}

export async function createAccountInvitation(
  adminUserId: string,
  input: {
    note: string;
    weeklyMeasurements: number;
    monthlySpendUsd: number;
    serpDepth: number;
  },
  deps: { now?: Date; baseUrl?: string } = {},
): Promise<CreateAccountInvitationResponse> {
  const now = deps.now ?? new Date();
  const { token, sha256 } = newSecretToken();
  const row = await invitationRepo.insert({
    ...input,
    tokenSha256: sha256,
    expiresAt: new Date(now.getTime() + INVITATION_VALID_DAYS * DAY_MS),
    createdBy: adminUserId,
  });
  return {
    invitation: toInvitation(
      { invitation: row, usedByName: null, usedByEmail: null },
      now,
    ),
    url: invitationUrl(deps.baseUrl, token),
  };
}

/** Revoking a revoked invitation changes nothing; a used one cannot be. */
export async function revokeAccountInvitation(
  cuid: string,
  now: Date = new Date(),
): Promise<{ invitation: AccountInvitation }> {
  await invitationRepo.revoke(cuid, now);
  const row = await invitationRepo.findByCuid(cuid);
  if (!row) throw new ServiceError(404, "Invitation not found");
  if (row.invitation.usedAt) {
    throw new ServiceError(409, "This invitation was already used", {
      code: "invitation_used",
    });
  }
  return { invitation: toInvitation(row, now) };
}
