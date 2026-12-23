import { and, asc, eq, gte, inArray, lt, lte, sql } from "drizzle-orm";

import { db } from "#server/db";
import {
  accountSpendDaily,
  providerActualDaily,
  providerCharges,
  providerCostDaily,
  providerCostEntries,
} from "#server/db/schema.postgres";

export type ProviderCostEntryRow = typeof providerCostEntries.$inferSelect;
export type NewProviderCostEntry = typeof providerCostEntries.$inferInsert;

/**
 * Inserts a ledger entry. Returns its id, or `null` when the entry already
 * exists: the unique key on `(provider, external_task_id)` makes a re-delivered
 * or re-imported task a no-op, and the caller then writes nothing else for it.
 */
export async function insertEntry(
  values: NewProviderCostEntry,
): Promise<number | null> {
  const rows = await db
    .insert(providerCostEntries)
    .values(values)
    .onConflictDoNothing()
    .returning({ id: providerCostEntries.id });
  return rows[0]?.id ?? null;
}

export async function insertCharges(
  rows: {
    entryId: number;
    projectId: number;
    feature: string;
    chargedUsd: number;
  }[],
): Promise<void> {
  if (rows.length === 0) return;
  await db.insert(providerCharges).values(rows).onConflictDoNothing();
}

/** Adds to the charged amount of one project, provider, feature and UTC day. */
export async function addCostDaily(input: {
  day: string;
  projectId: number | null;
  provider: string;
  feature: string;
  chargedUsd: number;
  calls: number;
  cachedCalls: number;
}): Promise<void> {
  await db
    .insert(providerCostDaily)
    .values(input)
    .onConflictDoUpdate({
      target: [
        providerCostDaily.day,
        providerCostDaily.projectId,
        providerCostDaily.provider,
        providerCostDaily.feature,
      ],
      set: {
        chargedUsd: sql`${providerCostDaily.chargedUsd} + ${input.chargedUsd}`,
        calls: sql`${providerCostDaily.calls} + ${input.calls}`,
        cachedCalls: sql`${providerCostDaily.cachedCalls} + ${input.cachedCalls}`,
      },
    });
}

/** Adds to what one account was charged on a UTC day. */
export async function addAccountDaily(input: {
  day: string;
  userId: string;
  chargedUsd: number;
}): Promise<void> {
  await db
    .insert(accountSpendDaily)
    .values(input)
    .onConflictDoUpdate({
      target: [accountSpendDaily.day, accountSpendDaily.userId],
      set: {
        chargedUsd: sql`${accountSpendDaily.chargedUsd} + ${input.chargedUsd}`,
      },
    });
}

/** Adds to the actual provider cost of one scope, provider, feature and UTC day. */
export async function addActualDaily(input: {
  day: string;
  scope: "project" | "system";
  provider: string;
  feature: string;
  costUsd: number;
  calls: number;
  cachedCalls: number;
}): Promise<void> {
  await db
    .insert(providerActualDaily)
    .values(input)
    .onConflictDoUpdate({
      target: [
        providerActualDaily.day,
        providerActualDaily.scope,
        providerActualDaily.provider,
        providerActualDaily.feature,
      ],
      set: {
        costUsd: sql`${providerActualDaily.costUsd} + ${input.costUsd}`,
        calls: sql`${providerActualDaily.calls} + ${input.calls}`,
        cachedCalls: sql`${providerActualDaily.cachedCalls} + ${input.cachedCalls}`,
      },
    });
}

/** The original (non-adjustment, non-cached) entry of an external provider task. */
export async function findEntryByExternalTaskId(
  provider: string,
  externalTaskId: string,
): Promise<ProviderCostEntryRow | null> {
  const rows = await db
    .select()
    .from(providerCostEntries)
    .where(
      and(
        eq(providerCostEntries.provider, provider),
        eq(providerCostEntries.externalTaskId, externalTaskId),
        eq(providerCostEntries.cached, false),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}

/** Sum of the adjustments that correct an entry. */
export async function sumAdjustments(entryId: number): Promise<number> {
  const rows = await db
    .select({
      total: sql<string>`coalesce(sum(${providerCostEntries.costUsd}), 0)`,
    })
    .from(providerCostEntries)
    .where(eq(providerCostEntries.adjustsEntryId, entryId));
  return Number(rows[0]?.total ?? 0);
}

export async function listEntriesByIds(
  ids: number[],
): Promise<ProviderCostEntryRow[]> {
  if (ids.length === 0) return [];
  return db
    .select()
    .from(providerCostEntries)
    .where(inArray(providerCostEntries.id, ids))
    .orderBy(asc(providerCostEntries.id));
}

export async function listChargesByEntry(
  entryId: number,
): Promise<(typeof providerCharges.$inferSelect)[]> {
  return db
    .select()
    .from(providerCharges)
    .where(eq(providerCharges.entryId, entryId))
    .orderBy(asc(providerCharges.id));
}

/**
 * Deletes ledger entries (and, by cascade, their charges and adjustments) older
 * than the cutoff. The daily rollups are kept: they are what every sum reads.
 */
export async function deleteEntriesOlderThan(cutoff: Date): Promise<number> {
  const rows = await db
    .delete(providerCostEntries)
    .where(lt(providerCostEntries.createdAt, cutoff))
    .returning({ id: providerCostEntries.id });
  return rows.length;
}

// -- Reads over the daily rollups (admin views, spend limits) ----------------

export type ActualDailySumRow = {
  feature: string;
  scope: "project" | "system";
  costUsd: number;
  calls: number;
  cachedCalls: number;
};

/** Actual provider cost per feature and scope over `[fromDay, toDay]` (UTC days). */
export async function sumActualDaily(
  fromDay: string,
  toDay: string,
): Promise<ActualDailySumRow[]> {
  const rows = await db
    .select({
      feature: providerActualDaily.feature,
      scope: providerActualDaily.scope,
      costUsd: sql<string>`coalesce(sum(${providerActualDaily.costUsd}), 0)`,
      calls: sql<string>`coalesce(sum(${providerActualDaily.calls}), 0)`,
      cachedCalls: sql<string>`coalesce(sum(${providerActualDaily.cachedCalls}), 0)`,
    })
    .from(providerActualDaily)
    .where(
      and(
        gte(providerActualDaily.day, fromDay),
        lte(providerActualDaily.day, toDay),
      ),
    )
    .groupBy(providerActualDaily.feature, providerActualDaily.scope);
  return rows.map((row) => ({
    ...row,
    costUsd: Number(row.costUsd),
    calls: Number(row.calls),
    cachedCalls: Number(row.cachedCalls),
  }));
}

/** Actual provider cost per UTC day over `[fromDay, toDay]`, all scopes. */
export async function sumActualDailyByDay(
  fromDay: string,
  toDay: string,
): Promise<{ day: string; costUsd: number }[]> {
  const rows = await db
    .select({
      day: providerActualDaily.day,
      costUsd: sql<string>`coalesce(sum(${providerActualDaily.costUsd}), 0)`,
    })
    .from(providerActualDaily)
    .where(
      and(
        gte(providerActualDaily.day, fromDay),
        lte(providerActualDaily.day, toDay),
      ),
    )
    .groupBy(providerActualDaily.day)
    .orderBy(asc(providerActualDaily.day));
  return rows.map((row) => ({ day: row.day, costUsd: Number(row.costUsd) }));
}

/** Charged amounts per UTC day over `[fromDay, toDay]`, all projects. */
export async function sumChargedDailyByDay(
  fromDay: string,
  toDay: string,
): Promise<{ day: string; chargedUsd: number }[]> {
  const rows = await db
    .select({
      day: providerCostDaily.day,
      chargedUsd: sql<string>`coalesce(sum(${providerCostDaily.chargedUsd}), 0)`,
    })
    .from(providerCostDaily)
    .where(
      and(
        gte(providerCostDaily.day, fromDay),
        lte(providerCostDaily.day, toDay),
      ),
    )
    .groupBy(providerCostDaily.day)
    .orderBy(asc(providerCostDaily.day));
  return rows.map((row) => ({
    day: row.day,
    chargedUsd: Number(row.chargedUsd),
  }));
}

/** The earliest day the ledger has data for: "recorded since". */
export async function findFirstActualDay(): Promise<string | null> {
  const rows = await db
    .select({ day: sql<string | null>`min(${providerActualDaily.day})` })
    .from(providerActualDaily);
  return rows[0]?.day ?? null;
}

export type ChargedDailySumRow = {
  projectId: number | null;
  feature: string;
  chargedUsd: number;
  calls: number;
  cachedCalls: number;
};

/** Charged amount per project and feature over `[fromDay, toDay]` (UTC days). */
export async function sumChargedDaily(
  fromDay: string,
  toDay: string,
): Promise<ChargedDailySumRow[]> {
  const rows = await db
    .select({
      projectId: providerCostDaily.projectId,
      feature: providerCostDaily.feature,
      chargedUsd: sql<string>`coalesce(sum(${providerCostDaily.chargedUsd}), 0)`,
      calls: sql<string>`coalesce(sum(${providerCostDaily.calls}), 0)`,
      cachedCalls: sql<string>`coalesce(sum(${providerCostDaily.cachedCalls}), 0)`,
    })
    .from(providerCostDaily)
    .where(
      and(
        gte(providerCostDaily.day, fromDay),
        lte(providerCostDaily.day, toDay),
      ),
    )
    .groupBy(providerCostDaily.projectId, providerCostDaily.feature);
  return rows.map((row) => ({
    ...row,
    chargedUsd: Number(row.chargedUsd),
    calls: Number(row.calls),
    cachedCalls: Number(row.cachedCalls),
  }));
}

/** What one project was charged over `[fromDay, toDay]`. The project spend limit reads this. */
export async function sumChargedForProject(
  projectId: number,
  fromDay: string,
  toDay: string,
): Promise<number> {
  const rows = await db
    .select({
      total: sql<string>`coalesce(sum(${providerCostDaily.chargedUsd}), 0)`,
    })
    .from(providerCostDaily)
    .where(
      and(
        eq(providerCostDaily.projectId, projectId),
        gte(providerCostDaily.day, fromDay),
        lte(providerCostDaily.day, toDay),
      ),
    );
  return Number(rows[0]?.total ?? 0);
}

/** The actual provider cost (all scopes) over `[fromDay, toDay]`. The instance limits read this. */
export async function sumActualTotal(
  fromDay: string,
  toDay: string,
): Promise<number> {
  const rows = await db
    .select({
      total: sql<string>`coalesce(sum(${providerActualDaily.costUsd}), 0)`,
    })
    .from(providerActualDaily)
    .where(
      and(
        gte(providerActualDaily.day, fromDay),
        lte(providerActualDaily.day, toDay),
      ),
    );
  return Number(rows[0]?.total ?? 0);
}

export type ProjectChargedDailyRow = {
  day: string;
  feature: string;
  calls: number;
};

/** The units one project was booked per UTC day and feature over `[fromDay, toDay]`. */
export async function listChargedDailyForProject(
  projectId: number,
  fromDay: string,
  toDay: string,
): Promise<ProjectChargedDailyRow[]> {
  const rows = await db
    .select({
      day: providerCostDaily.day,
      feature: providerCostDaily.feature,
      calls: sql<string>`coalesce(sum(${providerCostDaily.calls}), 0)`,
    })
    .from(providerCostDaily)
    .where(
      and(
        eq(providerCostDaily.projectId, projectId),
        gte(providerCostDaily.day, fromDay),
        lte(providerCostDaily.day, toDay),
      ),
    )
    .groupBy(providerCostDaily.day, providerCostDaily.feature)
    .orderBy(asc(providerCostDaily.day));
  return rows.map((row) => ({
    day: row.day,
    feature: row.feature,
    calls: Number(row.calls),
  }));
}

/** The first day the project was charged for anything, or null. */
export async function findFirstChargedDayForProject(
  projectId: number,
): Promise<string | null> {
  const rows = await db
    .select({ day: sql<string | null>`min(${providerCostDaily.day})` })
    .from(providerCostDaily)
    .where(eq(providerCostDaily.projectId, projectId));
  return rows[0]?.day ?? null;
}
