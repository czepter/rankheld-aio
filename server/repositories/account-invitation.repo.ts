import {
  and,
  desc,
  eq,
  getTableColumns,
  gt,
  isNull,
  lt,
  or,
} from "drizzle-orm";

import { db } from "#server/db";
import { accountInvitations, user } from "#server/db/schema.postgres";

export type AccountInvitationRow = typeof accountInvitations.$inferSelect;

export type NewAccountInvitation = Pick<
  typeof accountInvitations.$inferInsert,
  | "tokenSha256"
  | "note"
  | "weeklyMeasurements"
  | "monthlySpendUsd"
  | "serpDepth"
  | "expiresAt"
  | "createdBy"
>;

/** An invitation with the account that used it. */
export type AccountInvitationWithUser = {
  invitation: AccountInvitationRow;
  usedByName: string | null;
  usedByEmail: string | null;
};

export async function insert(
  values: NewAccountInvitation,
): Promise<AccountInvitationRow> {
  const [row] = await db.insert(accountInvitations).values(values).returning();
  return row!;
}

const withUser = () =>
  db
    .select({
      invitation: getTableColumns(accountInvitations),
      usedByName: user.name,
      usedByEmail: user.email,
    })
    .from(accountInvitations)
    .leftJoin(user, eq(accountInvitations.usedBy, user.id));

export async function listAll(): Promise<AccountInvitationWithUser[]> {
  return withUser().orderBy(
    desc(accountInvitations.createdAt),
    desc(accountInvitations.id),
  );
}

export async function findByCuid(
  cuid: string,
): Promise<AccountInvitationWithUser | null> {
  const [row] = await withUser().where(eq(accountInvitations.cuid, cuid));
  return row ?? null;
}

/**
 * Reserves an open invitation for one sign-up, in one statement. A claim older
 * than `leaseCutoff` belongs to a sign-up that never finished.
 */
export async function claim(
  tokenSha256: string,
  now: Date,
  leaseCutoff: Date,
): Promise<{ id: number; claimedAt: Date } | null> {
  const [row] = await db
    .update(accountInvitations)
    .set({ claimedAt: now })
    .where(
      and(
        eq(accountInvitations.tokenSha256, tokenSha256),
        isNull(accountInvitations.usedAt),
        isNull(accountInvitations.revokedAt),
        gt(accountInvitations.expiresAt, now),
        or(
          isNull(accountInvitations.claimedAt),
          lt(accountInvitations.claimedAt, leaseCutoff),
        ),
      ),
    )
    .returning({
      id: accountInvitations.id,
      claimedAt: accountInvitations.claimedAt,
    });
  return row ? { id: row.id, claimedAt: row.claimedAt! } : null;
}

/** `claimedAt` is the fence: a claim that was taken over redeems nothing. */
export async function redeem(
  id: number,
  claimedAt: Date,
  userId: string,
  now: Date,
): Promise<{
  weeklyMeasurements: number;
  monthlySpendUsd: number;
  serpDepth: number | null;
  createdBy: string | null;
} | null> {
  const [row] = await db
    .update(accountInvitations)
    .set({ usedAt: now, usedBy: userId })
    .where(
      and(
        eq(accountInvitations.id, id),
        eq(accountInvitations.claimedAt, claimedAt),
        isNull(accountInvitations.usedAt),
        isNull(accountInvitations.revokedAt),
      ),
    )
    .returning({
      weeklyMeasurements: accountInvitations.weeklyMeasurements,
      monthlySpendUsd: accountInvitations.monthlySpendUsd,
      serpDepth: accountInvitations.serpDepth,
      createdBy: accountInvitations.createdBy,
    });
  return row ?? null;
}

export async function release(id: number, claimedAt: Date): Promise<void> {
  await db
    .update(accountInvitations)
    .set({ claimedAt: null })
    .where(
      and(
        eq(accountInvitations.id, id),
        eq(accountInvitations.claimedAt, claimedAt),
        isNull(accountInvitations.usedAt),
      ),
    );
}

export async function revoke(cuid: string, now: Date): Promise<void> {
  await db
    .update(accountInvitations)
    .set({ revokedAt: now })
    .where(
      and(
        eq(accountInvitations.cuid, cuid),
        isNull(accountInvitations.usedAt),
        isNull(accountInvitations.revokedAt),
      ),
    );
}
