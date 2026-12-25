import { sendEmail } from "#server/emails/send";
import { teamInvitationSubject } from "#server/emails/templates/teamInvitation";
import { componentLogger } from "#server/infra/logger";
import * as invitationRepo from "#server/repositories/team-invitation.repo";
import * as teamMemberRepo from "#server/repositories/team-member.repo";
import * as teamRepo from "#server/repositories/team.repo";
import * as userRepo from "#server/repositories/user.repo";
import { ServiceError } from "#server/services/errors";

import { requireTeamAccess } from "./access";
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

import type { EmailLocale } from "#server/emails/i18n";
import type {
  CreatedInvitation,
  CreateInvitationDeps,
  InvitationStatus,
  InvitationView,
} from "./invitation-rules";

const log = componentLogger("teamInvitations");

/**
 * Invites an address to a team. Only the team owner may (`team.manage`).
 * Inviting an address again replaces its open invitation.
 */
export async function createTeamInvitation(
  userId: string,
  teamCuid: string,
  input: { email: string; role: "editor" | "viewer"; locale?: EmailLocale },
  deps: CreateInvitationDeps = {},
): Promise<CreatedInvitation> {
  await assertTeamsEnabled();
  const { team } = await requireTeamAccess(userId, teamCuid, "team.manage");
  const now = (deps.now ?? (() => new Date()))();
  const email = input.email.trim().toLowerCase();

  const invitee = await userRepo.findByEmail(email);
  if (
    invitee &&
    (invitee.id === team.userId ||
      (await teamMemberRepo.findByTeamAndUser(team.id, invitee.id)))
  ) {
    throw new ServiceError(409, "Already a member of this team", {
      code: "already_member",
    });
  }

  const locale: EmailLocale = input.locale ?? "de";
  return issueInvitation({
    now,
    baseUrl: deps.baseUrl,
    locale,
    countCreatedSince: (since) =>
      invitationRepo.countCreatedSince(team.id, since),
    store: async (values) => {
      const row = await invitationRepo.insertReplacingOpen(
        {
          teamId: team.id,
          email,
          role: input.role,
          invitedBy: userId,
          ...values,
        },
        now,
      );
      if (!row) {
        throw new ServiceError(404, "Team not found", {
          code: "team_not_found",
        });
      }
      return row;
    },
    send: async (link) => {
      const inviter = await userRepo.findById(userId);
      const props = {
        inviterName: inviter?.name || inviter?.email || "",
        teamName: team.name,
        role: input.role,
        link,
        expiresInDays: INVITATION_TTL_DAYS,
      };
      await (deps.sendEmail ?? sendEmail)({
        template: "TeamInvitation",
        to: email,
        locale,
        props,
        subject: teamInvitationSubject(props, locale),
      });
    },
    mailFailed: (error, invitationCuid) =>
      log.error(
        { err: error, teamId: team.id, invitationCuid },
        "the invitation mail could not be sent; the invitation stays",
      ),
  });
}

/** Every invitation of the team, newest first. No links: they are not stored. */
export async function listTeamInvitations(
  userId: string,
  teamCuid: string,
  now: Date = new Date(),
): Promise<{ invitations: InvitationView[] }> {
  await assertTeamsEnabled();
  const { team } = await requireTeamAccess(userId, teamCuid, "team.manage");
  const rows = await invitationRepo.listByTeam(team.id, INVITATION_LIST_LIMIT);
  return { invitations: rows.map((row) => toInvitationView(row, now)) };
}

export async function revokeTeamInvitation(
  userId: string,
  teamCuid: string,
  invitationCuid: string,
  now: Date = new Date(),
): Promise<{ invitation: InvitationView }> {
  await assertTeamsEnabled();
  const { team } = await requireTeamAccess(userId, teamCuid, "team.manage");
  return withdrawInvitation(now, {
    revokeOpen: () => invitationRepo.revokeOpen(team.id, invitationCuid, now),
    find: () => invitationRepo.findByCuidAndTeam(team.id, invitationCuid),
  });
}

export type TeamInvitationPreview =
  | {
      kind: "team";
      status: "pending";
      teamName: string;
      role: "editor" | "viewer";
      email: string;
      accountExists: boolean;
    }
  | { kind: "team"; status: Exclude<InvitationStatus, "pending"> };

/** The preview of a team invitation that was found by its token. */
export async function previewTeamInvitation(
  invitation: invitationRepo.TeamInvitationRow,
  now: Date,
): Promise<TeamInvitationPreview> {
  const status = invitationStatus(invitation, now);
  if (status !== "pending") return { kind: "team", status };
  const team = await teamRepo.findById(invitation.teamId);
  if (!team) throw invitationNotFound();
  const account = await userRepo.findByEmail(invitation.email);
  return {
    kind: "team",
    status: "pending",
    teamName: team.name,
    role: invitation.role,
    email: invitation.email,
    accountExists: Boolean(account),
  };
}

export type AcceptedTeamInvitation = {
  kind: "team";
  team: { cuid: string; name: string };
  role: "editor" | "viewer";
  /** True when the person already was a member: the role they had stays. */
  alreadyMember: boolean;
};

/** Accepts a team invitation that was found by its token. */
export async function acceptTeamInvitation(
  account: { id: string; email: string },
  invitation: invitationRepo.TeamInvitationRow,
  now: Date,
): Promise<AcceptedTeamInvitation> {
  const refusal = refusalFor(invitation, account.email, now);
  if (refusal) throw refusal;

  const team = await teamRepo.findById(invitation.teamId);
  if (!team) throw invitationNotFound();
  if (team.userId === account.id) {
    throw new ServiceError(409, "Already a member of this team", {
      code: "already_member",
    });
  }

  const claimed = await invitationRepo.claimOpen({
    invitationId: invitation.id,
    teamId: team.id,
    userId: account.id,
    now,
  });
  if (!claimed) {
    // Someone was faster, it was withdrawn, or the team was deleted.
    const current = await invitationRepo.findByTokenSha256(
      invitation.tokenSha256,
    );
    if (!current) throw invitationNotFound();
    throw refusalFor(current, account.email, now) ?? invitationUsed();
  }
  return {
    kind: "team",
    team: { cuid: team.cuid, name: team.name },
    role: invitation.role,
    alreadyMember: !claimed.memberAdded,
  };
}
