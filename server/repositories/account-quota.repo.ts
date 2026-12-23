import { eq } from "drizzle-orm";

import { db } from "#server/db";
import { accountQuotas } from "#server/db/schema.postgres";

export async function findByUserId(
  userId: string,
): Promise<{ weeklyMeasurements: number | null } | null> {
  const [row] = await db
    .select({ weeklyMeasurements: accountQuotas.weeklyMeasurements })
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
