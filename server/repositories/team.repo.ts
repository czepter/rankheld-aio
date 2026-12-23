import { and, asc, count, eq, inArray, isNotNull, or, sql } from "drizzle-orm";

import { db } from "#server/db";
import { projects, teamMembers, teams, user } from "#server/db/schema.postgres";

import type { ProjectRole } from "~~/shared/utils/project-capabilities";

export type TeamRow = typeof teams.$inferSelect;

export type TeamWithRole = { team: TeamRow; role: ProjectRole };

/**
 * The person's teams: the ones they own and the ones they are a member of.
 * The join matches at most one row, so a team appears once.
 */
function selectAccess(userId: string) {
  return db
    .select({ team: teams, memberRole: teamMembers.role })
    .from(teams)
    .leftJoin(
      teamMembers,
      and(eq(teamMembers.teamId, teams.id), eq(teamMembers.userId, userId)),
    );
}

function reachableBy(userId: string) {
  return or(eq(teams.userId, userId), isNotNull(teamMembers.id));
}

function withRole(
  row: { team: TeamRow; memberRole: "editor" | "viewer" | null },
  userId: string,
): TeamWithRole {
  return {
    team: row.team,
    // `reachableBy` guarantees a member role when the person is not the owner.
    role: row.team.userId === userId ? "owner" : row.memberRole!,
  };
}

/** The team by cuid with the person's role, or null. Read on every request. */
export async function findAccessByCuid(
  teamCuid: string,
  userId: string,
): Promise<TeamWithRole | null> {
  const rows = await selectAccess(userId)
    .where(and(eq(teams.cuid, teamCuid), reachableBy(userId)))
    .limit(1);
  return rows[0] ? withRole(rows[0], userId) : null;
}

/** Every team the person owns or is a member of, oldest first. */
export async function listForUser(userId: string): Promise<TeamWithRole[]> {
  const rows = await selectAccess(userId)
    .where(reachableBy(userId))
    .orderBy(asc(teams.createdAt), asc(teams.id));
  return rows.map((row) => withRole(row, userId));
}

export type TeamFacts = {
  ownerName: string;
  /** Member rows; the owner is not one of them. */
  members: number;
  properties: number;
};

/** Owner name and sizes of these teams, by team id. */
export async function factsByIds(
  ids: readonly number[],
): Promise<Map<number, TeamFacts>> {
  if (ids.length === 0) return new Map();
  const list = [...ids];
  const [owners, members, properties] = await Promise.all([
    db
      .select({ id: teams.id, ownerName: user.name })
      .from(teams)
      .innerJoin(user, eq(user.id, teams.userId))
      .where(inArray(teams.id, list)),
    db
      .select({ teamId: teamMembers.teamId, total: count() })
      .from(teamMembers)
      .where(inArray(teamMembers.teamId, list))
      .groupBy(teamMembers.teamId),
    db
      .select({ teamId: projects.teamId, total: count() })
      .from(projects)
      .where(inArray(projects.teamId, list))
      .groupBy(projects.teamId),
  ]);
  const memberCount = new Map(members.map((row) => [row.teamId, row.total]));
  const propertyCount = new Map(
    properties.map((row) => [row.teamId, row.total]),
  );
  return new Map(
    owners.map((row) => [
      row.id,
      {
        ownerName: row.ownerName,
        members: memberCount.get(row.id) ?? 0,
        properties: propertyCount.get(row.id) ?? 0,
      },
    ]),
  );
}

export async function findById(id: number): Promise<TeamRow | null> {
  const rows = await db.select().from(teams).where(eq(teams.id, id)).limit(1);
  return rows[0] ?? null;
}

/**
 * Creates a team unless the person already owns `limit` of them. The lock per
 * person makes two creations at once count one after the other. Null when the
 * limit is reached.
 */
export async function insertWithinLimit(
  values: { userId: string; name: string },
  limit: number,
): Promise<TeamRow | null> {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`teams:${values.userId}`}))`,
    );
    const [owned] = await tx
      .select({ total: count() })
      .from(teams)
      .where(eq(teams.userId, values.userId));
    if ((owned?.total ?? 0) >= limit) return null;
    const rows = await tx.insert(teams).values(values).returning();
    return rows[0]!;
  });
}

export async function rename(
  id: number,
  name: string,
  now: Date,
): Promise<TeamRow | null> {
  const rows = await db
    .update(teams)
    .set({ name, updatedAt: now })
    .where(eq(teams.id, id))
    .returning();
  return rows[0] ?? null;
}

/** The properties of a team, by name. */
export async function listProperties(
  teamId: number,
): Promise<{ cuid: string; name: string; rootUrl: string }[]> {
  return db
    .select({
      cuid: projects.cuid,
      name: projects.name,
      rootUrl: projects.rootUrl,
    })
    .from(projects)
    .where(eq(projects.teamId, teamId))
    .orderBy(asc(projects.name), asc(projects.id));
}
