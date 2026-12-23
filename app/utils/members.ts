/**
 * What the members page shows, mirroring MemberView and InvitationView in
 * server/services/teams.
 */
import type {
  MemberRole,
  ProjectRole,
} from "~~/shared/utils/project-capabilities";

export type Member = {
  /** Null for the owner. */
  cuid: string | null;
  name: string;
  email: string;
  role: ProjectRole;
  joinedAt: string | null;
  isSelf: boolean;
  /**
   * The role of the person's own row in a property; null for the owner and for
   * somebody who is there through the team alone. Not sent for team members.
   */
  directRole?: MemberRole | null;
  /** Of a property's members: the person is in the property's team. */
  viaTeam?: boolean;
};

export type Invitation = {
  cuid: string;
  email: string;
  role: MemberRole;
  status: "pending" | "used" | "revoked" | "expired";
  expiresAt: string;
  createdAt: string;
};

export type OpenInvitation = Invitation & {
  status: "pending" | "expired";
  /** Whole days until the link stops working; 0 once it has. */
  daysLeft: number;
};

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The invitations still worth acting on, newest first, one per address: used
 * and withdrawn ones are history, and an expired one whose address has since
 * joined is over.
 */
export function openInvitations(
  invitations: readonly Invitation[],
  members: readonly Pick<Member, "email">[],
  now: Date,
): OpenInvitation[] {
  const joined = new Set(members.map((member) => member.email.toLowerCase()));
  const seen = new Set<string>();
  const open: OpenInvitation[] = [];
  for (const invitation of invitations) {
    const { status, email } = invitation;
    if (status !== "pending" && status !== "expired") continue;
    if (seen.has(email) || joined.has(email.toLowerCase())) continue;
    seen.add(email);
    const left = Date.parse(invitation.expiresAt) - now.getTime();
    open.push({
      ...invitation,
      status,
      daysLeft: Math.max(Math.ceil(left / DAY_MS), 0),
    });
  }
  return open;
}

/** Two letters for the avatar; the name stands next to it. */
export function initialsOf(name: string, email = ""): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters =
    words.length > 1
      ? words[0]!.charAt(0) + words[words.length - 1]!.charAt(0)
      : (words[0] ?? email).slice(0, 2);
  return letters.toUpperCase();
}

/** Enough to catch a typo before asking the server. */
export const looksLikeEmail = (value: string) =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
