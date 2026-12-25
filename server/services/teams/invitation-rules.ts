/*
 * What an invitation is, the same for a property and for a team (ADR-012 §4,
 * ADR-013): only the hash of the token is stored, it works once, for seven
 * days, for one address, and each property or team may create twenty in 24
 * hours. Storage and mail differ and are passed in.
 */
import { ServiceError } from "#server/services/errors";
import { maskInvitedEmail } from "~~/shared/utils/mask-invited-email";
import { appLink } from "~~/shared/utils/oauth-locale";

import { newInvitationToken } from "./invitation-token";

import type { EmailLocale } from "#server/emails/i18n";
import type { sendEmail } from "#server/emails/send";

/** How long a link works (ADR-012 §4). */
export const INVITATION_TTL_DAYS = 7;
/** Invitations one project or team may create per rolling 24 hours, revoked ones included. */
export const INVITATIONS_PER_DAY = 20;
export const INVITATION_LIST_LIMIT = 200;
const DAY_MS = 24 * 60 * 60 * 1000;

export type InvitationStatus = "pending" | "used" | "revoked" | "expired";

export type InvitationView = {
  cuid: string;
  email: string;
  role: "editor" | "viewer";
  status: InvitationStatus;
  expiresAt: string;
  createdAt: string;
  usedAt: string | null;
  revokedAt: string | null;
};

/** The columns both invitation tables share. */
export type InvitationRow = {
  id: number;
  cuid: string;
  email: string;
  role: "editor" | "viewer";
  expiresAt: Date;
  usedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
};

export function invitationStatus(
  row: Pick<InvitationRow, "usedAt" | "revokedAt" | "expiresAt">,
  now: Date,
): InvitationStatus {
  if (row.usedAt) return "used";
  if (row.revokedAt) return "revoked";
  return row.expiresAt.getTime() <= now.getTime() ? "expired" : "pending";
}

export function toInvitationView(
  row: InvitationRow,
  now: Date,
): InvitationView {
  return {
    cuid: row.cuid,
    email: row.email,
    role: row.role,
    status: invitationStatus(row, now),
    expiresAt: row.expiresAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    usedAt: row.usedAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
  };
}

export type CreateInvitationDeps = {
  now?: () => Date;
  baseUrl?: string;
  sendEmail?: typeof sendEmail;
};

export type CreatedInvitation = {
  invitation: InvitationView;
  /** The only time the token is available: it is not stored. */
  link: string;
  /** A failed mail does not lose the invitation; the link still works. */
  mail: "sent" | "failed";
};

function inviteLink(
  baseUrl: string | undefined,
  token: string,
  locale: EmailLocale,
): string {
  return appLink(
    baseUrl ?? process.env.BETTER_AUTH_URL ?? "http://localhost:9999",
    `/invite/${encodeURIComponent(token)}`,
    locale,
  );
}

/**
 * Stores a new invitation under the daily limit and mails its link. The mail
 * goes out after the invitation is stored; if it fails the invitation stays and
 * the answer says so, so the link can be copied instead.
 */
export async function issueInvitation(input: {
  now: Date;
  baseUrl?: string;
  /** The language of the mail; the link opens the app in it. */
  locale: EmailLocale;
  countCreatedSince: (since: Date) => Promise<number>;
  store: (values: {
    tokenSha256: string;
    expiresAt: Date;
  }) => Promise<InvitationRow>;
  send: (link: string) => Promise<unknown>;
  mailFailed: (error: unknown, invitationCuid: string) => void;
}): Promise<CreatedInvitation> {
  const { now } = input;
  const recent = await input.countCreatedSince(
    new Date(now.getTime() - DAY_MS),
  );
  if (recent >= INVITATIONS_PER_DAY) {
    throw new ServiceError(429, "Invitation limit reached", {
      code: "invitation_limit",
      limit: INVITATIONS_PER_DAY,
    });
  }

  const { token, sha256 } = newInvitationToken();
  const row = await input.store({
    tokenSha256: sha256,
    expiresAt: new Date(now.getTime() + INVITATION_TTL_DAYS * DAY_MS),
  });
  const link = inviteLink(input.baseUrl, token, input.locale);

  let mail: CreatedInvitation["mail"] = "sent";
  try {
    await input.send(link);
  } catch (error) {
    mail = "failed";
    input.mailFailed(error, row.cuid);
  }

  return { invitation: toInvitationView(row, now), link, mail };
}

/**
 * Revokes an open invitation. Revoking one that is already revoked or expired
 * changes nothing; a used one is 409, because the person is a member by now.
 */
export async function withdrawInvitation(
  now: Date,
  store: {
    revokeOpen: () => Promise<InvitationRow | null>;
    find: () => Promise<InvitationRow | null>;
  },
): Promise<{ invitation: InvitationView }> {
  const revoked = await store.revokeOpen();
  if (revoked) return { invitation: toInvitationView(revoked, now) };

  const existing = await store.find();
  if (!existing) throw new ServiceError(404, "Invitation not found");
  if (existing.usedAt) {
    throw new ServiceError(409, "Invitation was already accepted", {
      code: "invitation_used",
    });
  }
  return { invitation: toInvitationView(existing, now) };
}

export const invitationNotFound = () =>
  new ServiceError(404, "Invitation not found", {
    code: "invitation_not_found",
  });

export const invitationUsed = () =>
  new ServiceError(409, "This invitation was already used", {
    code: "invitation_used",
  });

/** Why an invitation cannot be accepted, in the order a person should hear it. */
export function refusalFor(
  invitation: InvitationRow,
  accountEmail: string,
  now: Date,
): ServiceError | null {
  const status = invitationStatus(invitation, now);
  if (status === "used") return invitationUsed();
  if (status === "revoked") {
    return new ServiceError(410, "This invitation was withdrawn", {
      code: "invitation_revoked",
    });
  }
  if (status === "expired") {
    return new ServiceError(410, "This invitation has expired", {
      code: "invitation_expired",
    });
  }
  if (invitation.email !== accountEmail.trim().toLowerCase()) {
    return new ServiceError(
      403,
      "This invitation was sent to a different e-mail address. Sign in with that address to accept it.",
      {
        code: "invitation_email_mismatch",
        invitedEmail: maskInvitedEmail(invitation.email),
      },
    );
  }
  return null;
}
