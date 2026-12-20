import { sendEmail } from "#server/emails/send";
import { projectInvitationSubject } from "#server/emails/templates/projectInvitation";
import { componentLogger } from "#server/infra/logger";
import * as invitationRepo from "#server/repositories/project-invitation.repo";
import * as memberRepo from "#server/repositories/project-member.repo";
import * as userRepo from "#server/repositories/user.repo";
import { ServiceError } from "#server/services/errors";
import { asSystem } from "#server/services/context";
import {
  findProjectByIdAsSystem,
  requireProjectAccess,
} from "#server/services/projects/access";

import { assertTeamsEnabled } from "./gate";
import { hashInvitationToken, newInvitationToken } from "./invitation-token";

import type { EmailLocale } from "#server/emails/i18n";
import type { ProjectInvitationRow } from "#server/repositories/project-invitation.repo";

const log = componentLogger("projectInvitations");

/** How long a link works (ADR-012 §4). */
export const INVITATION_TTL_DAYS = 7;
/** Invitations one project may create per rolling 24 hours, revoked ones included. */
export const INVITATIONS_PER_DAY = 20;
const LIST_LIMIT = 200;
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

export function invitationStatus(
  row: Pick<ProjectInvitationRow, "usedAt" | "revokedAt" | "expiresAt">,
  now: Date,
): InvitationStatus {
  if (row.usedAt) return "used";
  if (row.revokedAt) return "revoked";
  return row.expiresAt.getTime() <= now.getTime() ? "expired" : "pending";
}

function toView(row: ProjectInvitationRow, now: Date): InvitationView {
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

export type CreateInvitationInput = {
  email: string;
  role: "editor" | "viewer";
  /** The language of the mail. German unless said otherwise. */
  locale?: EmailLocale;
};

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

function inviteLink(baseUrl: string | undefined, token: string): string {
  const base = (
    baseUrl ??
    process.env.BETTER_AUTH_URL ??
    "http://localhost:9999"
  ).replace(/\/+$/, "");
  return `${base}/invite/${encodeURIComponent(token)}`;
}

/**
 * Invites an address to a project. Only the owner may (`members.manage`).
 * Inviting an address again replaces its open invitation. The mail goes out
 * after the invitation is stored; if it fails the invitation stays and the
 * answer says so, so the owner can copy the link instead.
 */
export async function createInvitation(
  userId: string,
  projectCuid: string,
  input: CreateInvitationInput,
  deps: CreateInvitationDeps = {},
): Promise<CreatedInvitation> {
  await assertTeamsEnabled();
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "members.manage",
  );
  const now = (deps.now ?? (() => new Date()))();
  const email = input.email.trim().toLowerCase();

  const invitee = await userRepo.findByEmail(email);
  if (invitee) {
    const isOwner = invitee.id === project.userId;
    const isMember =
      !isOwner &&
      (await memberRepo.findByProjectAndUser(project.id, invitee.id));
    if (isOwner || isMember) {
      throw new ServiceError(409, "Already a member of this project", {
        code: "already_member",
      });
    }
  }

  const recent = await invitationRepo.countCreatedSince(
    project.id,
    new Date(now.getTime() - DAY_MS),
  );
  if (recent >= INVITATIONS_PER_DAY) {
    throw new ServiceError(429, "Invitation limit reached", {
      code: "invitation_limit",
      limit: INVITATIONS_PER_DAY,
    });
  }

  const { token, sha256 } = newInvitationToken();
  const row = await invitationRepo.insertReplacingOpen(
    {
      projectId: project.id,
      email,
      role: input.role,
      tokenSha256: sha256,
      expiresAt: new Date(now.getTime() + INVITATION_TTL_DAYS * DAY_MS),
      invitedBy: userId,
    },
    now,
  );
  const link = inviteLink(deps.baseUrl, token);

  const locale: EmailLocale = input.locale ?? "de";
  let mail: CreatedInvitation["mail"] = "sent";
  try {
    const inviter = await userRepo.findById(userId);
    const props = {
      inviterName: inviter?.name || inviter?.email || "",
      projectName: project.name,
      role: input.role,
      link,
      expiresInDays: INVITATION_TTL_DAYS,
    };
    await (deps.sendEmail ?? sendEmail)({
      template: "ProjectInvitation",
      to: email,
      locale,
      props,
      subject: projectInvitationSubject(props, locale),
    });
  } catch (error) {
    mail = "failed";
    log.error(
      { err: error, projectId: project.id, invitationCuid: row.cuid },
      "the invitation mail could not be sent; the invitation stays",
    );
  }

  return { invitation: toView(row, now), link, mail };
}

/** Every invitation of the project, newest first, with its state. No links: they are not stored. */
export async function listInvitations(
  userId: string,
  projectCuid: string,
  now: Date = new Date(),
): Promise<{ invitations: InvitationView[] }> {
  await assertTeamsEnabled();
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "members.manage",
  );
  const rows = await invitationRepo.listByProject(project.id, LIST_LIMIT);
  return { invitations: rows.map((row) => toView(row, now)) };
}

/**
 * Revokes an open invitation. Revoking one that is already revoked or expired
 * is fine and changes nothing; a used one is 409, because the person is a
 * member by now and is removed as a member.
 */
export async function revokeInvitation(
  userId: string,
  projectCuid: string,
  invitationCuid: string,
  now: Date = new Date(),
): Promise<{ invitation: InvitationView }> {
  await assertTeamsEnabled();
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "members.manage",
  );
  const revoked = await invitationRepo.revokeOpen(
    project.id,
    invitationCuid,
    now,
  );
  if (revoked) return { invitation: toView(revoked, now) };

  const existing = await invitationRepo.findByCuidAndProject(
    project.id,
    invitationCuid,
  );
  if (!existing) throw new ServiceError(404, "Invitation not found");
  if (existing.usedAt) {
    throw new ServiceError(409, "Invitation was already accepted", {
      code: "invitation_used",
    });
  }
  return { invitation: toView(existing, now) };
}

const MASK = "***";

/** `p***@example.com`: enough for a person to see which address was meant. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at <= 0) return MASK;
  return `${email.slice(0, 1)}${MASK}${email.slice(at)}`;
}

export type InvitationPreview =
  | {
      status: "pending";
      projectName: string;
      role: "editor" | "viewer";
      email: string;
      accountExists: boolean;
    }
  | { status: Exclude<InvitationStatus, "pending"> };

/**
 * What the page behind the link needs before anybody has signed in: the
 * address to pre-fill and whether that address already has an account. The
 * token is the credential, so whoever holds it may see the address it was sent
 * to. A used, revoked or expired link shows only that.
 */
export async function previewInvitation(
  token: string,
  now: Date = new Date(),
): Promise<InvitationPreview> {
  await assertTeamsEnabled();
  const invitation = await invitationRepo.findByTokenSha256(
    hashInvitationToken(token),
  );
  if (!invitation)
    throw new ServiceError(404, "Invitation not found", {
      code: "invitation_not_found",
    });
  const status = invitationStatus(invitation, now);
  if (status !== "pending") return { status };
  const project = await findProjectByIdAsSystem(
    asSystem("invitation:preview"),
    invitation.projectId,
  );
  if (!project)
    throw new ServiceError(404, "Invitation not found", {
      code: "invitation_not_found",
    });
  const account = await userRepo.findByEmail(invitation.email);
  return {
    status: "pending",
    projectName: project.name,
    role: invitation.role,
    email: invitation.email,
    accountExists: Boolean(account),
  };
}

export type AcceptedInvitation = {
  project: { cuid: string; name: string };
  role: "editor" | "viewer";
  /** True when the person already was a member: the role they had stays. */
  alreadyMember: boolean;
};

/** Why an invitation cannot be accepted, in the order a person should hear it. */
function refusalFor(
  invitation: ProjectInvitationRow,
  accountEmail: string,
  now: Date,
): ServiceError | null {
  const status = invitationStatus(invitation, now);
  if (status === "used") {
    return new ServiceError(409, "This invitation was already used", {
      code: "invitation_used",
    });
  }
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
        invitedEmail: maskEmail(invitation.email),
      },
    );
  }
  return null;
}

/**
 * Accepts an invitation for the signed-in account. The account's address must
 * be the one the invitation was sent to. The invitation is used up and the
 * membership created in one transaction, so two accepts at once make one
 * member and one `invitation_used`.
 */
export async function acceptInvitation(
  userId: string,
  token: string,
  now: Date = new Date(),
): Promise<AcceptedInvitation> {
  await assertTeamsEnabled();
  const account = await userRepo.findById(userId);
  if (!account) throw new ServiceError(401, "Unauthorized");

  const invitation = await invitationRepo.findByTokenSha256(
    hashInvitationToken(token),
  );
  if (!invitation) {
    throw new ServiceError(404, "Invitation not found", {
      code: "invitation_not_found",
    });
  }
  const refusal = refusalFor(invitation, account.email, now);
  if (refusal) throw refusal;

  const project = await findProjectByIdAsSystem(
    asSystem("invitation:accept"),
    invitation.projectId,
  );
  if (!project) {
    throw new ServiceError(404, "Invitation not found", {
      code: "invitation_not_found",
    });
  }
  if (project.userId === userId) {
    throw new ServiceError(409, "Already a member of this project", {
      code: "already_member",
    });
  }

  const claimed = await invitationRepo.claimOpen({
    invitationId: invitation.id,
    userId,
    now,
  });
  if (!claimed) {
    // Someone was faster, or it was withdrawn a moment ago: say which.
    const current = await invitationRepo.findByTokenSha256(
      hashInvitationToken(token),
    );
    throw (
      (current && refusalFor(current, account.email, now)) ??
      new ServiceError(409, "This invitation was already used", {
        code: "invitation_used",
      })
    );
  }
  return {
    project: { cuid: project.cuid, name: project.name },
    role: invitation.role,
    alreadyMember: !claimed.memberAdded,
  };
}
