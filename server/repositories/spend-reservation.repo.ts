import { and, eq, gt, inArray, lte, sql } from "drizzle-orm";

import { db } from "#server/db";
import { spendReservations } from "#server/db/schema.postgres";

/** One key for every request: the instance limits touch all of them. */
const INSTANCE_LOCK_KEY = 4_300_043;

/**
 * Takes the instance-wide transaction lock. Held until the surrounding
 * transaction ends, so the three reads and the insert of a reservation cannot
 * interleave with another reservation. Must run inside `inTransaction`.
 */
export async function lockInstance(): Promise<void> {
  await db.execute(sql`select pg_advisory_xact_lock(${INSTANCE_LOCK_KEY})`);
}

export type NewReservation = {
  projectId: number | null;
  userId: string | null;
  feature: string;
  class: "scheduled" | "adhoc";
  reservedUsd: number;
  reservedActualUsd: number;
  expiresAt: Date;
};

export async function insert(values: NewReservation): Promise<number> {
  const [row] = await db
    .insert(spendReservations)
    .values(values)
    .returning({ id: spendReservations.id });
  return row!.id;
}

/** Open reservations that have not expired count; an expired one is ignored. */
const stillOpen = (now: Date) =>
  and(
    eq(spendReservations.state, "open"),
    gt(spendReservations.expiresAt, now),
  );

/** What project `projectId` has reserved right now (project-limit side). */
export async function sumOpenReservedUsd(
  projectIds: number[],
  now: Date,
): Promise<Map<number, number>> {
  if (projectIds.length === 0) return new Map();
  const rows = await db
    .select({
      projectId: spendReservations.projectId,
      total: sql<string>`coalesce(sum(${spendReservations.reservedUsd}), 0)`,
    })
    .from(spendReservations)
    .where(
      and(stillOpen(now), inArray(spendReservations.projectId, projectIds)),
    )
    .groupBy(spendReservations.projectId);
  return new Map(rows.map((row) => [row.projectId!, Number(row.total)]));
}

/** The worst-case provider cost reserved right now (instance-limit side). */
export async function sumOpenReservedActualUsd(now: Date): Promise<number> {
  const [row] = await db
    .select({
      total: sql<string>`coalesce(sum(${spendReservations.reservedActualUsd}), 0)`,
    })
    .from(spendReservations)
    .where(stillOpen(now));
  return Number(row?.total ?? 0);
}

/** Turns an open reservation into spent money. A no-op when it is not open. */
export async function markSettled(
  id: number,
  settled: {
    chargedUsd: number;
    actualUsd: number;
    ledgerEntryId: number | null;
  },
  now: Date,
): Promise<void> {
  await db
    .update(spendReservations)
    .set({
      state: "settled",
      settledUsd: settled.chargedUsd,
      settledActualUsd: settled.actualUsd,
      ledgerEntryId: settled.ledgerEntryId,
      closedAt: now,
    })
    .where(
      and(eq(spendReservations.id, id), eq(spendReservations.state, "open")),
    );
}

/** Gives open reservations back. Settled or expired ones are left alone. */
export async function markReleased(ids: number[], now: Date): Promise<void> {
  if (ids.length === 0) return;
  await db
    .update(spendReservations)
    .set({ state: "released", closedAt: now })
    .where(
      and(
        inArray(spendReservations.id, ids),
        eq(spendReservations.state, "open"),
      ),
    );
}

/** Marks open reservations past their expiry as `expired`. Returns how many. */
export async function sweepExpired(now: Date): Promise<number> {
  const rows = await db
    .update(spendReservations)
    .set({ state: "expired", closedAt: now })
    .where(
      and(
        eq(spendReservations.state, "open"),
        lte(spendReservations.expiresAt, now),
      ),
    )
    .returning({ id: spendReservations.id });
  return rows.length;
}
