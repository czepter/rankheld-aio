import { and, eq, inArray, isNotNull } from "drizzle-orm";

import { db } from "#server/db";
import { accountQuotas } from "#server/db/schema.postgres";

export async function findByUserId(
  userId: string,
): Promise<{
  weeklyMeasurements: number | null;
  monthlySpendUsd: number | null;
} | null> {
  const [row] = await db
    .select({
      weeklyMeasurements: accountQuotas.weeklyMeasurements,
      monthlySpendUsd: accountQuotas.monthlySpendUsd,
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
