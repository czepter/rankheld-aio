/**
 * What a person may do in a project (RANKH-81, ADR "Projekt-Mitglieder").
 *
 * The table lives here, in code, and not in the database: a role is stored as
 * one word (`editor`, `viewer`), and what it permits changes with a release,
 * not with a migration. The owner is `projects.user_id`, never a row of
 * `project_members`.
 */

export const CAPABILITIES = [
  /** See the project and everything stored in it. */
  "project.read",
  /** Keywords, groups, notes, settings, starting a sync. */
  "project.write",
  /** Actions with a cost confirmation, anything that books DataForSEO. */
  "project.spend",
  /** Connect or disconnect Google (Search Console, Analytics) and Bing. */
  "google.connect",
  /** Invite, change a role, remove a person. */
  "members.manage",
  /** Create, list and revoke public share links of the project's pages. */
  "share.manage",
  /** Delete the project, hand it over. */
  "project.delete",
  /** Switch the project's mails (they all go to the owner) on or off. */
  "project.mail",
] as const;

export type Capability = (typeof CAPABILITIES)[number];

export const MEMBER_ROLES = ["editor", "viewer"] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];

export type ProjectRole = "owner" | MemberRole;

export const ROLE_CAPABILITIES: Readonly<
  Record<ProjectRole, ReadonlySet<Capability>>
> = {
  owner: new Set(CAPABILITIES),
  editor: new Set<Capability>([
    "project.read",
    "project.write",
    "project.spend",
  ]),
  viewer: new Set<Capability>(["project.read"]),
};

export function roleHasCapability(
  role: ProjectRole,
  capability: Capability,
): boolean {
  return ROLE_CAPABILITIES[role].has(capability);
}
