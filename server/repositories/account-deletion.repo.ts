import { and, eq, inArray, isNull, lt, ne, notExists, sql } from "drizzle-orm";

import { db } from "#server/db";
import { accountDeletions, user } from "#server/db/schema.postgres";

export type AccountDeletionRow = typeof accountDeletions.$inferSelect;

export async function findByUserId(
  userId: string,
): Promise<AccountDeletionRow | null> {
  const [row] = await db
    .select()
    .from(accountDeletions)
    .where(eq(accountDeletions.userId, userId))
    .limit(1);
  return row ?? null;
}

/** Keeps an existing row, so a repeated request changes nothing. */
export async function insertIfAbsent(values: {
  userId: string;
  email: string;
  name: string;
  requestedBy: string;
  projectsTotal: number;
}): Promise<void> {
  await db
    .insert(accountDeletions)
    .values({ ...values, status: "pending" })
    .onConflictDoNothing();
}

export async function update(
  userId: string,
  fields: Partial<Omit<AccountDeletionRow, "userId" | "updatedAt">>,
): Promise<void> {
  await db
    .update(accountDeletions)
    .set({ ...fields, updatedAt: new Date() })
    .where(eq(accountDeletions.userId, userId));
}

export async function markRunning(userId: string): Promise<void> {
  const now = new Date();
  await db
    .update(accountDeletions)
    .set({
      status: "running",
      attempts: sql`${accountDeletions.attempts} + 1`,
      startedAt: sql`coalesce(${accountDeletions.startedAt}, ${now.toISOString()})`,
      lastError: null,
      updatedAt: now,
    })
    .where(eq(accountDeletions.userId, userId));
}

export async function incrementProjectsDeleted(
  userId: string,
): Promise<number> {
  const [row] = await db
    .update(accountDeletions)
    .set({
      projectsDeleted: sql`${accountDeletions.projectsDeleted} + 1`,
      updatedAt: new Date(),
    })
    .where(eq(accountDeletions.userId, userId))
    .returning({ projectsDeleted: accountDeletions.projectsDeleted });
  return row?.projectsDeleted ?? 0;
}

export async function countRevocation(
  userId: string,
  revoked: boolean,
): Promise<void> {
  await db
    .update(accountDeletions)
    .set({
      ...(revoked
        ? { googleRevoked: sql`${accountDeletions.googleRevoked} + 1` }
        : {
            googleRevokeFailed: sql`${accountDeletions.googleRevokeFailed} + 1`,
          }),
      updatedAt: new Date(),
    })
    .where(eq(accountDeletions.userId, userId));
}

/** Unfinished deletions that nothing has touched since `before`. */
export async function listStaleUserIds(before: Date): Promise<string[]> {
  const rows = await db
    .select({ userId: accountDeletions.userId })
    .from(accountDeletions)
    .where(
      and(
        inArray(accountDeletions.status, ["pending", "running", "failed"]),
        lt(accountDeletions.updatedAt, before),
      ),
    );
  return rows.map((row) => row.userId);
}

/**
 * Which of these accounts may not spend: the user row is gone, the account is
 * banned, or its deletion is not finished.
 */
export async function listBlockedSpenders(
  userIds: readonly string[],
): Promise<string[]> {
  if (userIds.length === 0) return [];
  const allowed = await db
    .select({ id: user.id })
    .from(user)
    .where(
      and(
        inArray(user.id, [...userIds]),
        isNull(user.bannedAt),
        notExists(
          db
            .select({ one: sql`1` })
            .from(accountDeletions)
            .where(
              and(
                eq(accountDeletions.userId, user.id),
                ne(accountDeletions.status, "done"),
              ),
            ),
        ),
      ),
    );
  const ok = new Set(allowed.map((row) => row.id));
  return userIds.filter((id) => !ok.has(id));
}
