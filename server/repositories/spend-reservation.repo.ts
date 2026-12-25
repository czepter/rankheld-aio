import { and, eq, gt, inArray, lt, lte, ne, sql } from "drizzle-orm";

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
  /** The account the money counts against; null for work without a project. */
  ownerId: string | null;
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

/**
 * Deletes reservations that were closed (settled, released or expired) before
 * `cutoff`. Open ones are never touched. Returns how many went.
 */
export async function deleteClosedBefore(cutoff: Date): Promise<number> {
  const rows = await db
    .delete(spendReservations)
    .where(
      and(
        ne(spendReservations.state, "open"),
        lt(spendReservations.closedAt, cutoff),
      ),
    )
    .returning({ id: spendReservations.id });
  return rows.length;
}

/**
 * What counts against the limits right now, read in ONE statement (one
 * snapshot): the charges and actual cost already booked plus the open
 * reservations. Reading them one after the other lets a settle commit in
 * between (the reservation closes and the booking appears), and that money
 * would count in neither read.
 */
export async function readCommittedSnapshot(
  projectIds: number[],
  period: { monthStart: string; day: string },
  now: Date,
  ownerIds: readonly string[] = [],
): Promise<{
  /** Charged this month plus open reservations, per project. */
  projectMonth: Map<number, number>;
  /** Charged this month plus open reservations, per owning account. */
  accountMonth: Map<string, number>;
  /** Actual provider cost of the day plus open worst-case provider cost. */
  instanceDay: number;
  instanceMonth: number;
}> {
  const ids =
    projectIds.length === 0
      ? sql`null`
      : sql.join(
          projectIds.map((id) => sql`${id}`),
          sql`, `,
        );
  const owners =
    ownerIds.length === 0
      ? sql`null`
      : sql.join(
          ownerIds.map((id) => sql`${id}`),
          sql`, `,
        );
  const nowText = now.toISOString();
  const rows = await db.execute<{
    projects: { project_id: number; usd: string }[];
    accounts: { owner_id: string; usd: string }[];
    actual_day: string;
    actual_month: string;
    reserved_actual: string;
  }>(sql`
    select
      coalesce((
        select json_agg(json_build_object('project_id', p.project_id, 'usd', p.usd))
        from (
          select project_id, sum(usd) as usd
          from (
            select project_id, charged_usd as usd
              from provider_cost_daily
             where project_id in (${ids})
               and day >= ${period.monthStart}::date
               and day <= ${period.day}::date
            union all
            select project_id, reserved_usd as usd
              from spend_reservations
             where state = 'open'
               and expires_at > ${nowText}::timestamptz
               and project_id in (${ids})
          ) x
          group by project_id
        ) p
      ), '[]'::json) as projects,
      coalesce((
        select json_agg(json_build_object('owner_id', a.owner_id, 'usd', a.usd))
        from (
          select owner_id, sum(usd) as usd
          from (
            select user_id as owner_id, charged_usd as usd
              from account_spend_daily
             where user_id in (${owners})
               and day >= ${period.monthStart}::date
               and day <= ${period.day}::date
            union all
            select owner_id, reserved_usd as usd
              from spend_reservations
             where state = 'open'
               and expires_at > ${nowText}::timestamptz
               and owner_id in (${owners})
          ) y
          group by owner_id
        ) a
      ), '[]'::json) as accounts,
      (select coalesce(sum(cost_usd), 0) from provider_actual_daily
        where day = ${period.day}::date) as actual_day,
      (select coalesce(sum(cost_usd), 0) from provider_actual_daily
        where day >= ${period.monthStart}::date
          and day <= ${period.day}::date) as actual_month,
      (select coalesce(sum(reserved_actual_usd), 0) from spend_reservations
        where state = 'open'
          and expires_at > ${nowText}::timestamptz) as reserved_actual
  `);
  const row = rows[0];
  const reservedActual = Number(row?.reserved_actual ?? 0);
  return {
    projectMonth: new Map(
      (row?.projects ?? []).map((entry) => [
        entry.project_id,
        Number(entry.usd),
      ]),
    ),
    accountMonth: new Map(
      (row?.accounts ?? []).map((entry) => [entry.owner_id, Number(entry.usd)]),
    ),
    instanceDay: Number(row?.actual_day ?? 0) + reservedActual,
    instanceMonth: Number(row?.actual_month ?? 0) + reservedActual,
  };
}

/**
 * One project's month per feature: what was charged (`provider_cost_daily`,
 * with its call count) plus its open reservations, which count as money but
 * not yet as a call. Read in ONE statement, like `readCommittedSnapshot`, so a
 * settle cannot make an amount count twice or not at all. The amounts add up
 * to what that snapshot holds against the project.
 */
export async function readProjectMonthByFeature(
  projectId: number,
  period: { monthStart: string; day: string },
  now: Date,
): Promise<{ feature: string; calls: number; usd: number }[]> {
  const rows = await db.execute<{
    feature: string;
    calls: string;
    usd: string;
  }>(sql`
    select feature, sum(calls) as calls, sum(usd) as usd
    from (
      select feature, calls, charged_usd as usd
        from provider_cost_daily
       where project_id = ${projectId}
         and day >= ${period.monthStart}::date
         and day <= ${period.day}::date
      union all
      select feature, 0 as calls, reserved_usd as usd
        from spend_reservations
       where state = 'open'
         and expires_at > ${now.toISOString()}::timestamptz
         and project_id = ${projectId}
    ) x
    group by feature
  `);
  return [...rows].map((row) => ({
    feature: row.feature,
    calls: Number(row.calls),
    usd: Number(row.usd),
  }));
}

/**
 * The month of several projects, one row each that has anything: what was
 * charged with its call count, plus open reservations. ONE statement, like
 * `readProjectMonthByFeature`.
 */
export async function readProjectMonthTotals(
  projectIds: number[],
  period: { monthStart: string; day: string },
  now: Date,
): Promise<Map<number, { calls: number; usd: number }>> {
  if (projectIds.length === 0) return new Map();
  const ids = sql.join(
    projectIds.map((id) => sql`${id}`),
    sql`, `,
  );
  const rows = await db.execute<{
    project_id: number;
    calls: string;
    usd: string;
  }>(sql`
    select project_id, sum(calls) as calls, sum(usd) as usd
    from (
      select project_id, calls, charged_usd as usd
        from provider_cost_daily
       where project_id in (${ids})
         and day >= ${period.monthStart}::date
         and day <= ${period.day}::date
      union all
      select project_id, 0 as calls, reserved_usd as usd
        from spend_reservations
       where state = 'open'
         and expires_at > ${now.toISOString()}::timestamptz
         and project_id in (${ids})
    ) x
    group by project_id
  `);
  return new Map(
    [...rows].map((row) => [
      Number(row.project_id),
      { calls: Number(row.calls), usd: Number(row.usd) },
    ]),
  );
}
