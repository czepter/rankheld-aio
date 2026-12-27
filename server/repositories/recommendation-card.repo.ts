import { and, count, desc, eq, gte, inArray, sql } from "drizzle-orm";

import { db } from "#server/db";
import { recommendationCards } from "#server/db/schema.postgres";

import type { RecommendationExecutor } from "./recommendation-run.repo";

export type RecommendationCardRow = typeof recommendationCards.$inferSelect;
export type NewRecommendationCard = typeof recommendationCards.$inferInsert;

/** Every open card of a project (at most a few dozen: one per page). */
export async function listOpen(
  projectId: number,
): Promise<RecommendationCardRow[]> {
  return db
    .select()
    .from(recommendationCards)
    .where(
      and(
        eq(recommendationCards.projectId, projectId),
        eq(recommendationCards.state, "open"),
      ),
    )
    .orderBy(
      desc(recommendationCards.possibleClicks),
      recommendationCards.pageUrl,
    );
}

/** Open cards, most possible clicks first, for the read path. */
export async function listOpenTop(
  projectId: number,
  limit: number,
): Promise<RecommendationCardRow[]> {
  return (await listOpen(projectId)).slice(0, limit);
}

/** Count of open cards for a project. */
export async function countOpen(projectId: number): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(recommendationCards)
    .where(
      and(
        eq(recommendationCards.projectId, projectId),
        eq(recommendationCards.state, "open"),
      ),
    );

  return Number(row?.total ?? 0);
}

/** Done cards with `done_at` on or after `since`, newest cutoff first. */
export async function listDoneSince(
  projectId: number,
  since: string,
  limit: number,
): Promise<RecommendationCardRow[]> {
  return db
    .select()
    .from(recommendationCards)
    .where(
      and(
        eq(recommendationCards.projectId, projectId),
        eq(recommendationCards.state, "done"),
        gte(recommendationCards.doneAt, since),
      ),
    )
    .orderBy(desc(recommendationCards.doneAt), desc(recommendationCards.id))
    .limit(limit);
}

export async function insertMany(
  executor: RecommendationExecutor,
  rows: NewRecommendationCard[],
): Promise<{ id: number; pageUrl: string }[]> {
  if (rows.length === 0) return [];

  return executor.insert(recommendationCards).values(rows).returning({
    id: recommendationCards.id,
    pageUrl: recommendationCards.pageUrl,
  });
}

/**
 * Rewrites the computed columns of existing cards, keyed on `id`. Every row
 * carries the full card, because the statement is an upsert.
 */
export async function updateMany(
  executor: RecommendationExecutor,
  rows: (NewRecommendationCard & { id: number })[],
): Promise<void> {
  if (rows.length === 0) return;

  await executor
    .insert(recommendationCards)
    .values(rows)
    .onConflictDoUpdate({
      target: recommendationCards.id,
      set: {
        pageId: sql`excluded.page_id`,
        pageCuid: sql`excluded.page_cuid`,
        state: sql`excluded.state`,
        windowStart: sql`excluded.window_start`,
        windowEnd: sql`excluded.window_end`,
        possibleClicks: sql`excluded.possible_clicks`,
        basis: sql`excluded.basis`,
        signals: sql`excluded.signals`,
        doneAt: sql`excluded.done_at`,
        effect: sql`excluded.effect`,
        computedAt: sql`excluded.computed_at`,
      },
    });
}

/** Steps go with their card (cascade). */
export async function deleteMany(
  executor: RecommendationExecutor,
  ids: number[],
): Promise<void> {
  if (ids.length === 0) return;

  await executor
    .delete(recommendationCards)
    .where(inArray(recommendationCards.id, ids));
}
