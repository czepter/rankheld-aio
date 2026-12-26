import {
  and,
  count,
  countDistinct,
  eq,
  inArray,
  isNotNull,
  isNull,
  ne,
  or,
  sql,
} from "drizzle-orm";

import { db } from "#server/db";
import {
  analyticsTokenConnections,
  bingConnections,
  gaConnections,
  gscConnections,
  mcpApiKeys,
  pages,
  performanceAnnotations,
  projectGscProperties,
  projectInvitations,
  projectMembers,
  projects,
  serpKeywords,
  teamInvitations,
  teamMembers,
  trackedKeywords,
  user,
  verification,
  workerTaskEvents,
} from "#server/db/schema.postgres";

/** The queries that find and remove everything one account owns (RANKH-109). */

const ownedProjectIds = (userId: string) =>
  db
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.userId, userId));

/**
 * For the current transaction: a cascading delete may have to decompress more
 * TimescaleDB tuples than the default limit allows.
 */
export async function liftDecompressionLimit(): Promise<void> {
  await db.execute(
    sql`set local timescaledb.max_tuples_decompressed_per_dml_transaction = 0`,
  );
}

export async function countImpact(userId: string) {
  const one = async (query: Promise<{ c: number }[]>) =>
    (await query)[0]?.c ?? 0;
  return {
    projects: await one(
      db
        .select({ c: count() })
        .from(projects)
        .where(eq(projects.userId, userId)),
    ),
    keywords: await one(
      db
        .select({ c: count() })
        .from(trackedKeywords)
        .where(inArray(trackedKeywords.projectId, ownedProjectIds(userId))),
    ),
    searchConsole: await one(
      db
        .select({ c: count() })
        .from(gscConnections)
        .where(eq(gscConnections.userId, userId)),
    ),
    analytics: await one(
      db
        .select({ c: count() })
        .from(gaConnections)
        .where(eq(gaConnections.userId, userId)),
    ),
    bing: await one(
      db
        .select({ c: count() })
        .from(bingConnections)
        .where(eq(bingConnections.userId, userId)),
    ),
    analyticsTokens: await one(
      db
        .select({ c: count() })
        .from(analyticsTokenConnections)
        .where(eq(analyticsTokenConnections.userId, userId)),
    ),
    // Other people's projects, reached as a project member or through a team.
    memberships: await one(
      db
        .select({ c: countDistinct(projects.id) })
        .from(projects)
        .leftJoin(
          projectMembers,
          and(
            eq(projectMembers.projectId, projects.id),
            eq(projectMembers.userId, userId),
          ),
        )
        .leftJoin(
          teamMembers,
          and(
            eq(teamMembers.teamId, projects.teamId),
            eq(teamMembers.userId, userId),
          ),
        )
        .where(
          and(
            ne(projects.userId, userId),
            or(isNotNull(projectMembers.id), isNotNull(teamMembers.id)),
          ),
        ),
    ),
    apiKeys: await one(
      db
        .select({ c: count() })
        .from(mcpApiKeys)
        .where(
          and(eq(mcpApiKeys.userId, userId), isNull(mcpApiKeys.revokedAt)),
        ),
    ),
  };
}

export async function banIfNotBanned(userId: string, at: Date): Promise<void> {
  await db
    .update(user)
    .set({ bannedAt: at, updatedAt: at })
    .where(and(eq(user.id, userId), isNull(user.bannedAt)));
}

export async function deactivateTrackedKeywords(userId: string): Promise<void> {
  await db
    .update(trackedKeywords)
    .set({ active: false })
    .where(inArray(trackedKeywords.projectId, ownedProjectIds(userId)));
}

export async function listOwnedProjectIds(userId: string): Promise<number[]> {
  const rows = await ownedProjectIds(userId).orderBy(projects.id);
  return rows.map((row) => row.id);
}

/** Projects the account owns, is a member of, or reaches through a team. */
export async function listReachableProjectIds(
  userId: string,
): Promise<number[]> {
  const member = await db
    .select({ id: projectMembers.projectId })
    .from(projectMembers)
    .where(eq(projectMembers.userId, userId));
  const team = await db
    .select({ id: projects.id })
    .from(projects)
    .innerJoin(teamMembers, eq(teamMembers.teamId, projects.teamId))
    .where(eq(teamMembers.userId, userId));
  return [
    ...new Set([
      ...(await listOwnedProjectIds(userId)),
      ...member.map((row) => row.id),
      ...team.map((row) => row.id),
    ]),
  ];
}

export function listGscConnections(userId: string) {
  return db
    .select()
    .from(gscConnections)
    .where(eq(gscConnections.userId, userId));
}

export function listGaConnections(userId: string) {
  return db
    .select()
    .from(gaConnections)
    .where(eq(gaConnections.userId, userId));
}

/** Properties of any project let go of the connection, then it is deleted. */
export async function deleteGscConnection(id: number): Promise<void> {
  await db
    .update(projectGscProperties)
    .set({ gscConnectionId: null })
    .where(eq(projectGscProperties.gscConnectionId, id));
  await db.delete(gscConnections).where(eq(gscConnections.id, id));
}

export async function deleteGaConnection(id: number): Promise<void> {
  await db.delete(gaConnections).where(eq(gaConnections.id, id));
}

export async function listOwnedSerpKeywordIds(
  userId: string,
): Promise<number[]> {
  const rows = await db
    .selectDistinct({ id: trackedKeywords.serpKeywordId })
    .from(trackedKeywords)
    .where(inArray(trackedKeywords.projectId, ownedProjectIds(userId)));
  return rows.map((row) => row.id);
}

/**
 * Deletes one project of the account. Its worker task events go first: the
 * foreign key would only clear their ids and keep the job summaries. Run inside
 * a transaction.
 */
export async function deleteOwnedProject(
  projectId: number,
  userId: string,
): Promise<boolean> {
  const [owned] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .for("update");
  if (!owned) return false;
  await db
    .delete(workerTaskEvents)
    .where(
      or(
        eq(workerTaskEvents.projectId, projectId),
        inArray(
          workerTaskEvents.projectGscPropertyId,
          db
            .select({ id: projectGscProperties.id })
            .from(projectGscProperties)
            .where(eq(projectGscProperties.projectId, projectId)),
        ),
        inArray(
          workerTaskEvents.pageId,
          db
            .select({ id: pages.id })
            .from(pages)
            .where(eq(pages.projectId, projectId)),
        ),
      ),
    );
  await db.delete(projects).where(eq(projects.id, projectId));
  return true;
}

/**
 * Deletes the units among `ids` that no project tracks any more, and returns
 * the ids that no longer exist. Run inside a transaction: the units are locked
 * first, so a keyword added meanwhile is seen.
 */
export async function deleteUntrackedSerpKeywords(
  ids: number[],
): Promise<number[]> {
  if (ids.length === 0) return [];
  await db
    .select({ id: serpKeywords.id })
    .from(serpKeywords)
    .where(inArray(serpKeywords.id, ids))
    .for("update");
  await db
    .delete(serpKeywords)
    .where(
      and(
        inArray(serpKeywords.id, ids),
        sql`not exists (select 1 from ${trackedKeywords} where ${trackedKeywords.serpKeywordId} = ${serpKeywords.id})`,
      ),
    );
  const left = await db
    .select({ id: serpKeywords.id })
    .from(serpKeywords)
    .where(inArray(serpKeywords.id, ids));
  const kept = new Set(left.map((row) => row.id));
  return ids.filter((id) => !kept.has(id));
}

/**
 * Annotations written in other people's projects pass to the project owner. The
 * idempotency key goes: it is unique per author and could clash with the owner's.
 */
export async function reassignForeignAnnotations(
  userId: string,
): Promise<void> {
  await db
    .update(performanceAnnotations)
    .set({ userId: sql`${projects.userId}`, idempotencyKey: null })
    .from(projects)
    .where(
      and(
        eq(performanceAnnotations.projectId, projects.id),
        eq(performanceAnnotations.userId, userId),
        ne(projects.userId, userId),
      ),
    );
}

/** Invitations sent to the address and Better Auth's one-time records. */
export async function deleteAddressRecords(
  userId: string,
  email: string,
): Promise<void> {
  const address = email.toLowerCase();
  await db
    .delete(projectInvitations)
    .where(sql`lower(${projectInvitations.email}) = ${address}`);
  await db
    .delete(teamInvitations)
    .where(sql`lower(${teamInvitations.email}) = ${address}`);
  await db
    .delete(verification)
    .where(
      or(
        eq(verification.value, userId),
        sql`lower(${verification.identifier}) = ${address}`,
      ),
    );
}
