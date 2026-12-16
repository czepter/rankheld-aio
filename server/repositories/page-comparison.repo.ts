import { and, count, desc, eq, inArray, lt, sql } from "drizzle-orm";

import { db } from "#server/db";
import {
  pageComparisonPages,
  pageComparisons,
} from "#server/db/schema.postgres";
import type {
  ComparisonSerpContext,
  ComparisonSerpPage,
} from "~~/shared/types/page-comparison";
import type { SerpKeywordDevice } from "~~/shared/utils/serp-keyword-normalize";

export type PageComparisonRow = typeof pageComparisons.$inferSelect;

export type NewComparisonPage = {
  slot: 0 | 1 | 2;
  role: "own" | "rival";
  url: string;
  domain: string;
  rank: number | null;
  serp: ComparisonSerpPage | null;
  extractionVersion: number;
  scoreVersion: number;
};

export type CreateComparisonInput = {
  projectId: number;
  trackedKeywordId: number;
  keyword: string;
  device: SerpKeywordDevice;
  locationCode: number;
  languageCode: string;
  serpDate: string | null;
  serpContext: ComparisonSerpContext | null;
  pages: NewComparisonPage[];
};

const isRunning = eq(pageComparisons.status, "running");

/**
 * One transaction: the comparison and its pages. Throws the unique violation
 * of `page_comparisons_one_running` as it is; the service catches it.
 */
export async function createWithPages(
  input: CreateComparisonInput,
): Promise<PageComparisonRow> {
  return db.transaction(async (tx) => {
    const [comparison] = await tx
      .insert(pageComparisons)
      .values({
        projectId: input.projectId,
        trackedKeywordId: input.trackedKeywordId,
        keyword: input.keyword,
        device: input.device,
        locationCode: input.locationCode,
        languageCode: input.languageCode,
        serpDate: input.serpDate,
        serpContext: input.serpContext,
      })
      .returning();
    await tx.insert(pageComparisonPages).values(
      input.pages.map((page) => ({
        comparisonId: comparison!.id,
        projectId: input.projectId,
        slot: page.slot,
        role: page.role,
        url: page.url,
        domain: page.domain,
        rank: page.rank,
        serp: page.serp,
        extractionVersion: page.extractionVersion,
        scoreVersion: page.scoreVersion,
      })),
    );
    return comparison!;
  });
}

export async function findRunningByTrackedKeyword(
  projectId: number,
  trackedKeywordId: number,
): Promise<PageComparisonRow | undefined> {
  const rows = await db
    .select()
    .from(pageComparisons)
    .where(
      and(
        eq(pageComparisons.projectId, projectId),
        eq(pageComparisons.trackedKeywordId, trackedKeywordId),
        isRunning,
      ),
    )
    .limit(1);
  return rows[0];
}

/** Every running comparison of every project, for the liveness sweep. */
export async function listRunning(): Promise<
  {
    id: number;
    trackedKeywordId: number;
    startedAt: Date | null;
    createdAt: Date;
  }[]
> {
  return db
    .select({
      id: pageComparisons.id,
      trackedKeywordId: pageComparisons.trackedKeywordId,
      startedAt: pageComparisons.startedAt,
      createdAt: pageComparisons.createdAt,
    })
    .from(pageComparisons)
    .where(isRunning);
}

/** Only rows that are still running are touched. */
export async function failRunningByIds(
  ids: number[],
  at: Date,
): Promise<number> {
  if (ids.length === 0) return 0;
  const rows = await db
    .update(pageComparisons)
    .set({ status: "failed", finishedAt: at })
    .where(and(inArray(pageComparisons.id, ids), isRunning))
    .returning({ id: pageComparisons.id });
  return rows.length;
}

const startedOrCreated = sql`coalesce(${pageComparisons.startedAt}, ${pageComparisons.createdAt})`;

/**
 * Time-bound fallback only: the bound is `coalesce(started_at, created_at)`.
 * The service checks the liveness of the queue job first, and fails the pages
 * of the returned ids.
 */
export async function failStaleRunning(
  trackedKeywordId: number,
  before: Date,
  at: Date,
): Promise<number[]> {
  const rows = await db
    .update(pageComparisons)
    .set({ status: "failed", finishedAt: at })
    .where(
      and(
        eq(pageComparisons.trackedKeywordId, trackedKeywordId),
        isRunning,
        sql`${startedOrCreated} < ${before.toISOString()}::timestamptz`,
      ),
    )
    .returning({ id: pageComparisons.id });
  return rows.map((row) => row.id);
}

export async function failStaleRunningAll(
  before: Date,
  at: Date,
): Promise<number[]> {
  const rows = await db
    .update(pageComparisons)
    .set({ status: "failed", finishedAt: at })
    .where(
      and(
        isRunning,
        sql`${startedOrCreated} < ${before.toISOString()}::timestamptz`,
      ),
    )
    .returning({ id: pageComparisons.id });
  return rows.map((row) => row.id);
}

/** Instance-wide, for the `queue_busy` refusal. */
export async function countRunning(): Promise<number> {
  const rows = await db
    .select({ total: count() })
    .from(pageComparisons)
    .where(isRunning);
  return rows[0]?.total ?? 0;
}

export async function countCreatedSince(
  projectId: number,
  since: Date,
): Promise<number> {
  const rows = await db
    .select({ total: count() })
    .from(pageComparisons)
    .where(
      and(
        eq(pageComparisons.projectId, projectId),
        sql`${pageComparisons.createdAt} >= ${since.toISOString()}::timestamptz`,
      ),
    );
  return rows[0]?.total ?? 0;
}

export async function findByProjectAndCuid(
  projectId: number,
  cuid: string,
): Promise<PageComparisonRow | undefined> {
  const rows = await db
    .select()
    .from(pageComparisons)
    .where(
      and(
        eq(pageComparisons.projectId, projectId),
        eq(pageComparisons.cuid, cuid),
      ),
    )
    .limit(1);
  return rows[0];
}

/** Worker and system path: no project in hand. */
export async function findById(id: number): Promise<PageComparisonRow | null> {
  const rows = await db
    .select()
    .from(pageComparisons)
    .where(eq(pageComparisons.id, id))
    .limit(1);
  return rows[0] ?? null;
}

/** Newest first. */
export async function listByTrackedKeyword(
  projectId: number,
  trackedKeywordId: number,
  opts: { limit: number; beforeId?: number },
): Promise<PageComparisonRow[]> {
  return db
    .select()
    .from(pageComparisons)
    .where(
      and(
        eq(pageComparisons.projectId, projectId),
        eq(pageComparisons.trackedKeywordId, trackedKeywordId),
        opts.beforeId === undefined
          ? undefined
          : lt(pageComparisons.id, opts.beforeId),
      ),
    )
    .orderBy(desc(pageComparisons.createdAt), desc(pageComparisons.id))
    .limit(opts.limit);
}

export async function markStarted(id: number, at: Date): Promise<void> {
  await db
    .update(pageComparisons)
    .set({ startedAt: at })
    .where(eq(pageComparisons.id, id));
}

export async function finish(
  id: number,
  status: "done" | "partial" | "failed",
  at: Date,
): Promise<void> {
  await db
    .update(pageComparisons)
    .set({ status, finishedAt: at })
    .where(and(eq(pageComparisons.id, id), isRunning));
}
