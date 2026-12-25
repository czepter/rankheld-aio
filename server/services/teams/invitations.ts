import { sendEmail } from "#server/emails/send";
import { projectInvitationSubject } from "#server/emails/templates/projectInvitation";
import { componentLogger } from "#server/infra/logger";
import * as invitationRepo from "#server/repositories/project-invitation.repo";
import * as memberRepo from "#server/repositories/project-member.repo";
import * as teamInvitationRepo from "#server/repositories/team-invitation.repo";
import * as userRepo from "#server/repositories/user.repo";
import { ServiceError } from "#server/services/errors";
import { asSystem } from "#server/services/context";
import {
  findProjectByIdAsSystem,
  requireProjectAccess,
} from "#server/services/projects/access";

import { assertTeamsEnabled } from "./gate";
import {
  INVITATION_LIST_LIMIT,
  INVITATION_TTL_DAYS,
  invitationNotFound,
  invitationStatus,
  invitationUsed,
  issueInvitation,
  refusalFor,
  toInvitationView,
  withdrawInvitation,
} from "./invitation-rules";
import { hashInvitationToken } from "./invitation-token";
import {
  acceptTeamInvitation,
  previewTeamInvitation,
} from "./team-invitations";

import type { EmailLocale } from "#server/emails/i18n";
import type {
  CreatedInvitation,
  CreateInvitationDeps,
  InvitationStatus,
  InvitationView,
} from "./invitation-rules";
import type {
  AcceptedTeamInvitation,
  TeamInvitationPreview,
} from "./team-invitations";

export {
  INVITATION_TTL_DAYS,
  INVITATIONS_PER_DAY,
  invitationStatus,
} from "./invitation-rules";
export type {
  CreatedInvitation,
  CreateInvitationDeps,
  InvitationStatus,
  InvitationView,
} from "./invitation-rules";

const log = componentLogger("projectInvitations");

export type CreateInvitationInput = {
  email: string;
  role: "editor" | "viewer";
  /** The language of the mail. German unless said otherwise. */
  locale?: EmailLocale;
};

/**
 * Invites an address to a project. Only the owner may (`members.manage`).
 * Inviting an address again replaces its open invitation.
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

  const locale: EmailLocale = input.locale ?? "de";
  return issueInvitation({
    now,
    baseUrl: deps.baseUrl,
    locale,
    countCreatedSince: (since) =>
      invitationRepo.countCreatedSince(project.id, since),
    store: (values) =>
      invitationRepo.insertReplacingOpen(
        {
          projectId: project.id,
          email,
          role: input.role,
          invitedBy: userId,
          ...values,
        },
        now,
      ),
    send: async (link) => {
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
    },
    mailFailed: (error, invitationCuid) =>
      log.error(
        { err: error, projectId: project.id, invitationCuid },
        "the invitation mail could not be sent; the invitation stays",
      ),
  });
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
  const rows = await invitationRepo.listByProject(
    project.id,
    INVITATION_LIST_LIMIT,
  );
  return { invitations: rows.map((row) => toInvitationView(row, now)) };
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
  return withdrawInvitation(now, {
    revokeOpen: () =>
      invitationRepo.revokeOpen(project.id, invitationCuid, now),
    find: () => invitationRepo.findByCuidAndProject(project.id, invitationCuid),
  });
}

export { maskInvitedEmail as maskEmail } from "~~/shared/utils/mask-invited-email";

export type InvitationPreview =
  | {
      kind: "project";
      status: "pending";
      projectName: string;
      role: "editor" | "viewer";
      email: string;
      accountExists: boolean;
    }
  | { kind: "project"; status: Exclude<InvitationStatus, "pending"> }
  | TeamInvitationPreview;

/**
 * The invitation behind a token, to a property or to a team. Tokens are 256
 * random bits, so one of them is never in both tables.
 */
async function findByToken(token: string) {
  const sha256 = hashInvitationToken(token);
  const project = await invitationRepo.findByTokenSha256(sha256);
  if (project) return { kind: "project" as const, invitation: project };
  const team = await teamInvitationRepo.findByTokenSha256(sha256);
  if (team) return { kind: "team" as const, invitation: team };
  throw invitationNotFound();
}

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
  const found = await findByToken(token);
  if (found.kind === "team") {
    return previewTeamInvitation(found.invitation, now);
  }
  const { invitation } = found;
  const status = invitationStatus(invitation, now);
  if (status !== "pending") return { kind: "project", status };
  const project = await findProjectByIdAsSystem(
    asSystem("invitation:preview"),
    invitation.projectId,
  );
  if (!project) throw invitationNotFound();
  const account = await userRepo.findByEmail(invitation.email);
  return {
    kind: "project",
    status: "pending",
    projectName: project.name,
    role: invitation.role,
    email: invitation.email,
    accountExists: Boolean(account),
  };
}

export type AcceptedInvitation =
  | {
      kind: "project";
      project: { cuid: string; name: string };
      role: "editor" | "viewer";
      /** True when the person already was a member: the role they had stays. */
      alreadyMember: boolean;
    }
  | AcceptedTeamInvitation;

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

  const found = await findByToken(token);
  if (found.kind === "team") {
    return acceptTeamInvitation(account, found.invitation, now);
  }
  const { invitation } = found;
  const refusal = refusalFor(invitation, account.email, now);
  if (refusal) throw refusal;

  const project = await findProjectByIdAsSystem(
    asSystem("invitation:accept"),
    invitation.projectId,
  );
  if (!project) throw invitationNotFound();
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
      invitation.tokenSha256,
    );
    throw (
      (current && refusalFor(current, account.email, now)) ?? invitationUsed()
    );
  }
  return {
    kind: "project",
    project: { cuid: project.cuid, name: project.name },
    role: invitation.role,
    alreadyMember: !claimed.memberAdded,
  };
}
