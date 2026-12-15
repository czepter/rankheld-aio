import { and, asc, eq, inArray } from "drizzle-orm";

import { db } from "#server/db";
import { pageComparisonPages } from "#server/db/schema.postgres";
import type {
  ComparisonLighthouse,
  ComparisonPageReason,
  ComparisonPageStatus,
  PageComparisonScore,
  PageComparisonSignals,
} from "~~/shared/types/page-comparison";

export type ComparisonPageRow = typeof pageComparisonPages.$inferSelect;

const UNFINISHED = ["fetching", "lighthouse"] as const;

/** Slot ascending. */
export async function listByComparison(
  comparisonId: number,
): Promise<ComparisonPageRow[]> {
  return db
    .select()
    .from(pageComparisonPages)
    .where(eq(pageComparisonPages.comparisonId, comparisonId))
    .orderBy(asc(pageComparisonPages.slot));
}

/** The list view: comparison id, then slot ascending. */
export async function listByComparisonIds(
  ids: number[],
): Promise<ComparisonPageRow[]> {
  if (ids.length === 0) return [];
  return db
    .select()
    .from(pageComparisonPages)
    .where(inArray(pageComparisonPages.comparisonId, ids))
    .orderBy(
      asc(pageComparisonPages.comparisonId),
      asc(pageComparisonPages.slot),
    );
}

export async function setStatus(
  pageId: number,
  patch: {
    status: ComparisonPageStatus;
    statusReason?: ComparisonPageReason | null;
    startedAt?: Date;
  },
): Promise<void> {
  await db
    .update(pageComparisonPages)
    .set({
      status: patch.status,
      ...(patch.statusReason !== undefined
        ? { statusReason: patch.statusReason }
        : {}),
      ...(patch.startedAt ? { startedAt: patch.startedAt } : {}),
    })
    .where(eq(pageComparisonPages.id, pageId));
}

export async function saveFetched(
  pageId: number,
  values: {
    finalUrl: string | null;
    httpStatus: number | null;
    rendered: boolean;
    signals: PageComparisonSignals | null;
    fetchedAt: Date;
    status: ComparisonPageStatus;
    statusReason: ComparisonPageReason | null;
    extractionVersion: number;
  },
): Promise<void> {
  await db
    .update(pageComparisonPages)
    .set({
      finalUrl: values.finalUrl,
      httpStatus: values.httpStatus,
      rendered: values.rendered,
      signals: values.signals,
      fetchedAt: values.fetchedAt,
      status: values.status,
      statusReason: values.statusReason,
      extractionVersion: values.extractionVersion,
    })
    .where(eq(pageComparisonPages.id, pageId));
}

/** After each finished Lighthouse run. */
export async function setLighthouseRunsDone(
  pageId: number,
  done: number,
): Promise<void> {
  await db
    .update(pageComparisonPages)
    .set({ lighthouseRunsDone: done })
    .where(eq(pageComparisonPages.id, pageId));
}

export async function saveLighthouse(
  pageId: number,
  lighthouse: ComparisonLighthouse,
): Promise<void> {
  await db
    .update(pageComparisonPages)
    .set({ lighthouse })
    .where(eq(pageComparisonPages.id, pageId));
}

/** Ends a page; `score_total` follows the stored score. */
export async function saveResult(
  pageId: number,
  values: {
    status: "done" | "blocked" | "failed";
    statusReason: ComparisonPageReason | null;
    score: PageComparisonScore | null;
    scoreVersion: number;
    finishedAt: Date;
  },
): Promise<void> {
  await db
    .update(pageComparisonPages)
    .set({
      status: values.status,
      statusReason: values.statusReason,
      score: values.score,
      scoreTotal: values.score?.total ?? null,
      scoreVersion: values.scoreVersion,
      finishedAt: values.finishedAt,
    })
    .where(eq(pageComparisonPages.id, pageId));
}

/** For a retry: pages left in `fetching` or `lighthouse` start over. */
export async function resetUnfinished(comparisonId: number): Promise<void> {
  await db
    .update(pageComparisonPages)
    .set({ status: "queued", lighthouseRunsDone: 0 })
    .where(
      and(
        eq(pageComparisonPages.comparisonId, comparisonId),
        inArray(pageComparisonPages.status, [...UNFINISHED]),
      ),
    );
}

/** Last attempt: every page that did not finish becomes `failed`. */
export async function failUnfinishedPages(
  comparisonId: number,
  reason: ComparisonPageReason,
  at: Date,
): Promise<void> {
  await db
    .update(pageComparisonPages)
    .set({ status: "failed", statusReason: reason, finishedAt: at })
    .where(
      and(
        eq(pageComparisonPages.comparisonId, comparisonId),
        inArray(pageComparisonPages.status, ["queued", ...UNFINISHED]),
      ),
    );
}
