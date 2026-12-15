import { and, asc, eq, getTableColumns, lt, sql } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

import { db } from "#server/db";
import { auditLighthouseRuns } from "#server/db/schema.postgres";

import type { LighthouseDevice } from "~~/shared/types/lighthouse";

export type AuditLighthouseRunRow = typeof auditLighthouseRuns.$inferSelect;
export type NewAuditLighthouseRun = typeof auditLighthouseRuns.$inferInsert;

/** Every column but the payload: a run page lists many of these. */
const { payloadGz: _payload, ...LISTED } = getTableColumns(auditLighthouseRuns);

export type AuditLighthouseRunListed = Omit<
  AuditLighthouseRunRow,
  "payloadGz"
> & { hasPayload: boolean };

/** Rows that exist already are left as they are; returns the new ones. */
export async function insertPending(
  rows: NewAuditLighthouseRun[],
): Promise<AuditLighthouseRunRow[]> {
  if (rows.length === 0) return [];
  return db
    .insert(auditLighthouseRuns)
    .values(rows)
    .onConflictDoNothing()
    .returning();
}

export async function findById(
  id: number,
): Promise<AuditLighthouseRunRow | null> {
  const rows = await db
    .select()
    .from(auditLighthouseRuns)
    .where(eq(auditLighthouseRuns.id, id))
    .limit(1);
  return rows[0] ?? null;
}

export async function listByRun(
  runId: number,
): Promise<AuditLighthouseRunListed[]> {
  const rows = await db
    .select({
      ...LISTED,
      hasPayload: sql<boolean>`${auditLighthouseRuns.payloadGz} is not null`,
    })
    .from(auditLighthouseRuns)
    .where(eq(auditLighthouseRuns.runId, runId))
    .orderBy(asc(auditLighthouseRuns.id));
  return rows as AuditLighthouseRunListed[];
}

/** One row with its payload. */
export async function findWithPayload(
  runId: number,
  id: number,
): Promise<AuditLighthouseRunRow | null> {
  const rows = await db
    .select()
    .from(auditLighthouseRuns)
    .where(
      and(eq(auditLighthouseRuns.runId, runId), eq(auditLighthouseRuns.id, id)),
    )
    .limit(1);
  return rows[0] ?? null;
}

export async function listWithPayloads(
  runId: number,
): Promise<AuditLighthouseRunRow[]> {
  return db
    .select()
    .from(auditLighthouseRuns)
    .where(eq(auditLighthouseRuns.runId, runId))
    .orderBy(asc(auditLighthouseRuns.id));
}

export type AuditLighthouseResult = Partial<
  Pick<
    NewAuditLighthouseRun,
    | "lcp"
    | "fid"
    | "inp"
    | "cls"
    | "fcp"
    | "ttfb"
    | "speedIndex"
    | "tbt"
    | "tti"
    | "performanceScore"
    | "accessibilityScore"
    | "bestPracticesScore"
    | "seoScore"
    | "failedAudits"
    | "payloadGz"
    | "lighthouseVersion"
  >
> & { runDurationMs: number };

export async function markDone(
  id: number,
  result: AuditLighthouseResult,
): Promise<void> {
  await db
    .update(auditLighthouseRuns)
    .set({
      ...result,
      status: "done",
      errorMessage: null,
      measuredAt: new Date(),
    })
    .where(eq(auditLighthouseRuns.id, id));
}

export async function markFailed(
  id: number,
  failure: { errorMessage: string; runDurationMs: number },
): Promise<void> {
  await db
    .update(auditLighthouseRuns)
    .set({
      status: "failed",
      errorMessage: failure.errorMessage.slice(0, 1000),
      runDurationMs: failure.runDurationMs,
      measuredAt: new Date(),
    })
    .where(eq(auditLighthouseRuns.id, id));
}

/**
 * Settles the rows still pending since before `before` as failed and returns
 * the run of each, one entry per row. Such a row has no job left that will fill it in: its
 * job was lost, or it was never queued.
 */
export async function failStalePending(
  before: Date,
  errorMessage: string,
): Promise<number[]> {
  const rows = await db
    .update(auditLighthouseRuns)
    .set({
      status: "failed",
      errorMessage,
      runDurationMs: 0,
      measuredAt: new Date(),
    })
    .where(
      and(
        eq(auditLighthouseRuns.status, "pending"),
        lt(auditLighthouseRuns.createdAt, before),
      ),
    )
    .returning({ runId: auditLighthouseRuns.runId });
  return rows.map((row) => row.runId);
}

/** Means over the finished measurements of one device. */
export type AuditLighthouseDeviceStats = {
  performance: number | null;
  accessibility: number | null;
  bestPractices: number | null;
  seo: number | null;
  lcp: number | null;
  cls: number | null;
  tbt: number | null;
  fcp: number | null;
  speedIndex: number | null;
  ttfb: number | null;
  good: number;
  measured: number;
};

export type AuditLighthouseCounts = {
  pending: number;
  done: number;
  failed: number;
  /** Mean performance score of the finished measurements. */
  averageMobile: number | null;
  averageDesktop: number | null;
  /** A device without a finished measurement is missing. */
  byDevice: Partial<Record<LighthouseDevice, AuditLighthouseDeviceStats>>;
};

/** Upper bounds of a good rating, as the caller rates them. */
export type AuditLighthouseGoodLimits = {
  lcp: number;
  cls: number;
  tbt: number;
};

export async function countByRun(
  runId: number,
  good: AuditLighthouseGoodLimits,
): Promise<AuditLighthouseCounts> {
  const t = auditLighthouseRuns;
  const rows = await db
    .select({
      pending: sql<number>`(count(*) filter (where ${t.status} = 'pending'))::int`,
      done: sql<number>`(count(*) filter (where ${t.status} = 'done'))::int`,
      failed: sql<number>`(count(*) filter (where ${t.status} = 'failed'))::int`,
    })
    .from(t)
    .where(eq(t.runId, runId));

  const mean = (column: PgColumn) =>
    sql<number | null>`(avg(${column}))::float8`;
  const stats = await db
    .select({
      device: t.device,
      performance: mean(t.performanceScore),
      accessibility: mean(t.accessibilityScore),
      bestPractices: mean(t.bestPracticesScore),
      seo: mean(t.seoScore),
      lcp: mean(t.lcp),
      cls: mean(t.cls),
      tbt: mean(t.tbt),
      fcp: mean(t.fcp),
      speedIndex: mean(t.speedIndex),
      ttfb: mean(t.ttfb),
      good: sql<number>`(count(*) filter (where ${t.lcp}::float8 <= ${good.lcp}::float8 and ${t.cls}::float8 <= ${good.cls}::float8 and ${t.tbt}::float8 <= ${good.tbt}::float8))::int`,
      measured: sql<number>`(count(*) filter (where ${t.lcp} is not null and ${t.cls} is not null and ${t.tbt} is not null))::int`,
    })
    .from(t)
    .where(and(eq(t.runId, runId), eq(t.status, "done")))
    .groupBy(t.device);

  const byDevice: AuditLighthouseCounts["byDevice"] = {};
  for (const { device, ...rest } of stats) byDevice[device] = rest;
  return {
    pending: rows[0]?.pending ?? 0,
    done: rows[0]?.done ?? 0,
    failed: rows[0]?.failed ?? 0,
    averageMobile: byDevice.mobile?.performance ?? null,
    averageDesktop: byDevice.desktop?.performance ?? null,
    byDevice,
  };
}

export async function removeByRun(runId: number): Promise<void> {
  await db
    .delete(auditLighthouseRuns)
    .where(eq(auditLighthouseRuns.runId, runId));
}
