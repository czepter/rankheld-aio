import {
  and,
  count,
  desc,
  eq,
  gt,
  isNotNull,
  isNull,
  lt,
  lte,
  or,
  sql,
} from "drizzle-orm";

import { db } from "#server/db";
import {
  projects,
  projectShareLinks,
  trackedKeywordGroups,
  trackedKeywords,
  user,
} from "#server/db/schema.postgres";

export type ProjectShareLinkRow = typeof projectShareLinks.$inferSelect;

export type NewProjectShareLink = Pick<
  typeof projectShareLinks.$inferInsert,
  | "projectId"
  | "view"
  | "areas"
  | "trackedKeywordId"
  | "trackedKeywordGroupId"
  | "periodDays"
  | "locale"
  | "tokenSha256"
  | "expiresAt"
  | "createdBy"
>;

/** A link with what the owner's list shows about its target. */
export type ShareLinkWithTarget = {
  link: ProjectShareLinkRow;
  keyword: string | null;
  keywordCuid: string | null;
  groupName: string | null;
  groupCuid: string | null;
};

type Executor = Pick<typeof db, "update">;

/** Neither revoked nor expired. */
const isOpen = (now: Date) =>
  and(
    isNull(projectShareLinks.revokedAt),
    or(
      isNull(projectShareLinks.expiresAt),
      gt(projectShareLinks.expiresAt, now),
    ),
  );

function selectWithTarget() {
  return db
    .select({
      link: projectShareLinks,
      keyword: trackedKeywords.keyword,
      keywordCuid: trackedKeywords.cuid,
      groupName: trackedKeywordGroups.name,
      groupCuid: trackedKeywordGroups.cuid,
    })
    .from(projectShareLinks)
    .leftJoin(
      trackedKeywords,
      eq(trackedKeywords.id, projectShareLinks.trackedKeywordId),
    )
    .leftJoin(
      trackedKeywordGroups,
      eq(trackedKeywordGroups.id, projectShareLinks.trackedKeywordGroupId),
    );
}

const newestFirst = [
  desc(projectShareLinks.createdAt),
  desc(projectShareLinks.id),
] as const;

export async function listOpen(
  projectId: number,
  now: Date,
): Promise<ShareLinkWithTarget[]> {
  return selectWithTarget()
    .where(and(eq(projectShareLinks.projectId, projectId), isOpen(now)))
    .orderBy(...newestFirst);
}

/** The links that ended last, latest first. */
export async function listEnded(
  projectId: number,
  now: Date,
  limit: number,
): Promise<ShareLinkWithTarget[]> {
  return (
    selectWithTarget()
      .where(
        and(
          eq(projectShareLinks.projectId, projectId),
          or(
            isNotNull(projectShareLinks.revokedAt),
            lte(projectShareLinks.expiresAt, now),
          ),
        ),
      )
      /* Revoked or expired, whichever came first; LEAST ignores a null. */
      .orderBy(
        sql`least(${projectShareLinks.revokedAt}, ${projectShareLinks.expiresAt}) desc`,
        desc(projectShareLinks.id),
      )
      .limit(limit)
  );
}

export async function findByProjectAndCuid(
  projectId: number,
  cuid: string,
): Promise<ShareLinkWithTarget | null> {
  const rows = await selectWithTarget().where(
    and(
      eq(projectShareLinks.projectId, projectId),
      eq(projectShareLinks.cuid, cuid),
    ),
  );
  return rows[0] ?? null;
}

export type InsertUnderCapResult =
  | { inserted: true; row: ProjectShareLinkRow }
  | { inserted: false; reason: "limit" | "owner_changed" };

/**
 * Stores a link unless the project already has `cap` open ones. The project row
 * is locked for the transaction, so two creates at once count each other, and a
 * hand-over of the project cannot slip in between: a link never outlives the
 * ownership of the person who asked for it.
 */
export async function insertUnderCap(
  values: NewProjectShareLink,
  ownerId: string,
  cap: number,
  now: Date,
): Promise<InsertUnderCapResult> {
  return db.transaction(async (tx) => {
    const [project] = await tx
      .select({ userId: projects.userId })
      .from(projects)
      .where(eq(projects.id, values.projectId))
      .for("no key update");
    if (project?.userId !== ownerId) {
      return { inserted: false, reason: "owner_changed" };
    }
    const [open] = await tx
      .select({ total: count() })
      .from(projectShareLinks)
      .where(
        and(eq(projectShareLinks.projectId, values.projectId), isOpen(now)),
      );
    if ((open?.total ?? 0) >= cap) return { inserted: false, reason: "limit" };
    const [row] = await tx
      .insert(projectShareLinks)
      .values({ ...values, createdAt: now })
      .returning();
    return { inserted: true, row: row! };
  });
}

/** Ends a link that is not revoked yet. */
export async function revoke(
  projectId: number,
  cuid: string,
  now: Date,
): Promise<void> {
  await db
    .update(projectShareLinks)
    .set({ revokedAt: now })
    .where(
      and(
        eq(projectShareLinks.projectId, projectId),
        eq(projectShareLinks.cuid, cuid),
        isNull(projectShareLinks.revokedAt),
      ),
    );
}

/** Ends every open link of a project, inside the caller's transaction. */
export async function revokeOpen(
  executor: Executor,
  projectId: number,
  now: Date,
): Promise<void> {
  await executor
    .update(projectShareLinks)
    .set({ revokedAt: now })
    .where(and(eq(projectShareLinks.projectId, projectId), isOpen(now)));
}

/** What the public side needs of a link and its project. */
export type ResolvedShareLink = {
  link: ProjectShareLinkRow;
  projectCuid: string;
  rootUrl: string;
};

/**
 * The open link behind a token hash, or null: unknown, revoked, expired, the
 * project gone or its owner banned.
 */
export async function findOpenByTokenSha256(
  tokenSha256: string,
  now: Date,
): Promise<ResolvedShareLink | null> {
  const rows = await db
    .select({
      link: projectShareLinks,
      projectCuid: projects.cuid,
      rootUrl: projects.rootUrl,
    })
    .from(projectShareLinks)
    .innerJoin(projects, eq(projects.id, projectShareLinks.projectId))
    .innerJoin(user, eq(user.id, projects.userId))
    .where(
      and(
        eq(projectShareLinks.tokenSha256, tokenSha256),
        isOpen(now),
        isNull(user.bannedAt),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}

/** Records a visit, unless one was recorded after `notSince`. */
export async function touchLastAccessed(
  id: number,
  now: Date,
  notSince: Date,
): Promise<void> {
  await db
    .update(projectShareLinks)
    .set({ lastAccessedAt: now })
    .where(
      and(
        eq(projectShareLinks.id, id),
        or(
          isNull(projectShareLinks.lastAccessedAt),
          lt(projectShareLinks.lastAccessedAt, notSince),
        ),
      ),
    );
}
