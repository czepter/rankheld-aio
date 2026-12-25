import { and, eq, inArray, isNotNull } from "drizzle-orm";

import { db } from "#server/db";
import { accountQuotas, projects } from "#server/db/schema.postgres";
import { effectiveSerpDepth } from "#server/infra/serp-depth";

export async function findByUserId(userId: string): Promise<{
  weeklyMeasurements: number | null;
  monthlySpendUsd: number | null;
  serpDepth: number | null;
} | null> {
  const [row] = await db
    .select({
      weeklyMeasurements: accountQuotas.weeklyMeasurements,
      monthlySpendUsd: accountQuotas.monthlySpendUsd,
      serpDepth: accountQuotas.serpDepth,
    })
    .from(accountQuotas)
    .where(eq(accountQuotas.userId, userId))
    .limit(1);
  return row ?? null;
}

/** The quota a new account starts with. */
export async function insertForNewAccount(values: {
  userId: string;
  weeklyMeasurements: number;
  monthlySpendUsd: number;
  /** Null: the instance value (an invitation from before RANKH-106 depth). */
  serpDepth: number | null;
  updatedBy: string | null;
}): Promise<void> {
  await db.insert(accountQuotas).values(values);
}

/** Writes the measurement quota only; the row's other limits stay. */
export async function upsertWeeklyMeasurements(
  userId: string,
  weeklyMeasurements: number,
  updatedBy: string,
): Promise<void> {
  await db
    .insert(accountQuotas)
    .values({ userId, weeklyMeasurements, updatedBy })
    .onConflictDoUpdate({
      target: accountQuotas.userId,
      set: { weeklyMeasurements, updatedBy, updatedAt: new Date() },
    });
}

/** Unlimited measurements again. An account without a row already is. */
export async function removeWeeklyMeasurements(
  userId: string,
  updatedBy: string,
): Promise<void> {
  await db
    .update(accountQuotas)
    .set({ weeklyMeasurements: null, updatedBy, updatedAt: new Date() })
    .where(eq(accountQuotas.userId, userId));
}

/** The spend cap of each of these accounts that has one. */
export async function findMonthlySpendByUserIds(
  userIds: readonly string[],
): Promise<Map<string, number>> {
  if (userIds.length === 0) return new Map();
  const rows = await db
    .select({
      userId: accountQuotas.userId,
      monthlySpendUsd: accountQuotas.monthlySpendUsd,
    })
    .from(accountQuotas)
    .where(
      and(
        inArray(accountQuotas.userId, [...userIds]),
        isNotNull(accountQuotas.monthlySpendUsd),
      ),
    );
  return new Map(rows.map((row) => [row.userId, row.monthlySpendUsd!]));
}

/** Writes the spend cap only; the row's other limits stay. */
export async function upsertMonthlySpend(
  userId: string,
  monthlySpendUsd: number,
  updatedBy: string,
): Promise<void> {
  await db
    .insert(accountQuotas)
    .values({ userId, monthlySpendUsd, updatedBy })
    .onConflictDoUpdate({
      target: accountQuotas.userId,
      set: { monthlySpendUsd, updatedBy, updatedAt: new Date() },
    });
}

/** Unlimited spend again. An account without a row already is. */
export async function removeMonthlySpend(
  userId: string,
  updatedBy: string,
): Promise<void> {
  await db
    .update(accountQuotas)
    .set({ monthlySpendUsd: null, updatedBy, updatedAt: new Date() })
    .where(eq(accountQuotas.userId, userId));
}

/** The own SERP depth of each of these accounts that has one. */
export async function findSerpDepthByUserIds(
  userIds: readonly string[],
): Promise<Map<string, number>> {
  if (userIds.length === 0) return new Map();
  const rows = await db
    .select({
      userId: accountQuotas.userId,
      serpDepth: accountQuotas.serpDepth,
    })
    .from(accountQuotas)
    .where(
      and(
        inArray(accountQuotas.userId, [...new Set(userIds)]),
        isNotNull(accountQuotas.serpDepth),
      ),
    );
  return new Map(rows.map((row) => [row.userId, row.serpDepth!]));
}

/**
 * The own SERP depth of the current owner of each of these projects that has
 * one. A project whose owner has no own value is missing from the map.
 */
export async function findSerpDepthByProjectIds(
  projectIds: readonly number[],
): Promise<Map<number, number>> {
  if (projectIds.length === 0) return new Map();
  const rows = await db
    .select({ projectId: projects.id, serpDepth: accountQuotas.serpDepth })
    .from(projects)
    .innerJoin(accountQuotas, eq(accountQuotas.userId, projects.userId))
    .where(
      and(
        inArray(projects.id, [...new Set(projectIds)]),
        isNotNull(accountQuotas.serpDepth),
      ),
    );
  return new Map(rows.map((row) => [row.projectId, row.serpDepth!]));
}

/** Writes the SERP depth only; the row's other limits stay. */
export async function upsertSerpDepth(
  userId: string,
  serpDepth: number,
  updatedBy: string,
): Promise<void> {
  await db
    .insert(accountQuotas)
    .values({ userId, serpDepth, updatedBy })
    .onConflictDoUpdate({
      target: accountQuotas.userId,
      set: { serpDepth, updatedBy, updatedAt: new Date() },
    });
}

/** The instance depth again. An account without a row already has it. */
export async function removeSerpDepth(
  userId: string,
  updatedBy: string,
): Promise<void> {
  await db
    .update(accountQuotas)
    .set({ serpDepth: null, updatedBy, updatedAt: new Date() })
    .where(eq(accountQuotas.userId, userId));
}

/**
 * The depth up to which a project sees stored SERP results: its current
 * owner's effective depth. The project-scoped reads (`visibleToProject`) cut
 * items, own positions and fetched depth to it.
 */
export async function viewerSerpDepth(projectId: number): Promise<number> {
  const own = await findSerpDepthByProjectIds([projectId]);
  return effectiveSerpDepth(own.get(projectId));
}
