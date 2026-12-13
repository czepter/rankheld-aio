import {
  and,
  asc,
  count,
  eq,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
} from "drizzle-orm";

import { db } from "#server/db";
import { pageTargets, pages } from "#server/db/schema.postgres";

export type PageTargetRow = typeof pageTargets.$inferSelect;

export async function listByProjectId(
  projectId: number,
): Promise<PageTargetRow[]> {
  return db
    .select()
    .from(pageTargets)
    .where(eq(pageTargets.projectId, projectId));
}

/** One target per page; saving again replaces keyword and place. */
export async function upsert(values: {
  projectId: number;
  pageId: number;
  keyword: string;
  place: string | null;
}): Promise<PageTargetRow> {
  const [row] = await db
    .insert(pageTargets)
    .values(values)
    .onConflictDoUpdate({
      target: pageTargets.pageId,
      set: {
        keyword: values.keyword,
        place: values.place,
        updatedAt: new Date(),
      },
    })
    .returning();

  return row!;
}

export async function deleteByPageId(
  projectId: number,
  pageId: number,
): Promise<void> {
  await db
    .delete(pageTargets)
    .where(
      and(eq(pageTargets.projectId, projectId), eq(pageTargets.pageId, pageId)),
    );
}

export type TargetFilter = "all" | "set" | "unset";

/** Pages that can have a target: not known to answer with an error. */
function targetablePages(projectId: number, pattern: string | null) {
  const status = sql<number>`coalesce(${pages.finalStatusCode}, ${pages.statusCode})`;
  return and(
    eq(pages.projectId, projectId),
    or(isNull(status), lt(status, 400)),
    pattern === null
      ? undefined
      : or(ilike(pages.url, pattern), ilike(pages.title, pattern)),
  );
}

/** A page of the project's targetable pages with their target, shortest URL first. */
export async function listPagesWithTargets(args: {
  projectId: number;
  filter: TargetFilter;
  /** An `ILIKE` pattern over URL and title, or null for everything. */
  pattern: string | null;
  limit: number;
  offset: number;
}) {
  return db
    .select({
      pageId: pages.id,
      cuid: pages.cuid,
      url: pages.url,
      title: pages.title,
      keyword: pageTargets.keyword,
      place: pageTargets.place,
      updatedAt: pageTargets.updatedAt,
    })
    .from(pages)
    .leftJoin(pageTargets, eq(pageTargets.pageId, pages.id))
    .where(
      and(
        targetablePages(args.projectId, args.pattern),
        args.filter === "set" ? isNotNull(pageTargets.id) : undefined,
        args.filter === "unset" ? isNull(pageTargets.id) : undefined,
      ),
    )
    .orderBy(sql`length(${pages.url})`, asc(pages.url))
    .limit(args.limit)
    .offset(args.offset);
}

/** How many targetable pages exist and how many of them have a target. */
export async function countTargetablePages(
  projectId: number,
  pattern: string | null,
): Promise<{ total: number; withTarget: number }> {
  const [row] = await db
    .select({ total: count(), withTarget: count(pageTargets.id) })
    .from(pages)
    .leftJoin(pageTargets, eq(pageTargets.pageId, pages.id))
    .where(targetablePages(projectId, pattern));

  return {
    total: Number(row?.total ?? 0),
    withTarget: Number(row?.withTarget ?? 0),
  };
}

export async function findByPageIds(
  pageIds: number[],
): Promise<PageTargetRow[]> {
  if (pageIds.length === 0) return [];
  return db
    .select()
    .from(pageTargets)
    .where(inArray(pageTargets.pageId, pageIds));
}

/** Each target with the URL of its page. */
export async function listWithUrlByProjectId(
  projectId: number,
): Promise<{ url: string; keyword: string; place: string | null }[]> {
  return db
    .select({
      url: pages.url,
      keyword: pageTargets.keyword,
      place: pageTargets.place,
    })
    .from(pageTargets)
    .innerJoin(pages, eq(pages.id, pageTargets.pageId))
    .where(eq(pageTargets.projectId, projectId));
}
