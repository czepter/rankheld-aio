import { and, eq, gt, inArray, isNotNull, ne, or, sql } from "drizzle-orm";

import { db } from "#server/db";
import { projectMembers, projects, user } from "#server/db/schema.postgres";

import type { ProjectRole } from "~~/shared/utils/project-capabilities";

export type ProjectRow = typeof projects.$inferSelect;

/** A project row with the role the asking person holds in it. */
export type ProjectWithRole = ProjectRow & { role: ProjectRole };

/**
 * One query for the whole access decision: the project by cuid, left-joined to
 * the asking person's membership. A row comes back only when the person owns
 * the project or is a member of it; anyone else gets `null`, the same as for a
 * cuid that does not exist. Read on every request, never cached.
 */
export async function findAccessByCuid(
  projectCuid: string,
  userId: string,
): Promise<{ project: ProjectRow; role: ProjectRole } | null> {
  const rows = await db
    .select({ project: projects, memberRole: projectMembers.role })
    .from(projects)
    .leftJoin(
      projectMembers,
      and(
        eq(projectMembers.projectId, projects.id),
        eq(projectMembers.userId, userId),
      ),
    )
    .where(
      and(
        eq(projects.cuid, projectCuid),
        or(eq(projects.userId, userId), isNotNull(projectMembers.id)),
      ),
    )
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  return {
    project: row.project,
    role: row.project.userId === userId ? "owner" : row.memberRole!,
  };
}

/**
 * The unscoped-by-cuid lookup (no ownership check at all) that backs the
 * system-context path lives in `project-unsafe.repo.ts`, not here — it needs
 * to be its own module so an eslint `no-restricted-imports` rule can ban the
 * whole module for every service except ownership.ts. See that file's doc
 * comment for why.
 */

/**
 * The projects a person owns, and only those. For what belongs to the owner
 * alone: the project quota, tracked-keyword costs, the spend budget.
 */
export async function listOwnedByUser(userId: string): Promise<ProjectRow[]> {
  return db.select().from(projects).where(eq(projects.userId, userId));
}

/**
 * Every project a person can open: the ones they own and the ones they are a
 * member of, each with the role they hold.
 */
export async function listForMember(
  userId: string,
): Promise<ProjectWithRole[]> {
  const rows = await db
    .select({ project: projects, memberRole: projectMembers.role })
    .from(projects)
    .leftJoin(
      projectMembers,
      and(
        eq(projectMembers.projectId, projects.id),
        eq(projectMembers.userId, userId),
      ),
    )
    .where(or(eq(projects.userId, userId), isNotNull(projectMembers.id)));
  return rows.map((row) => ({
    ...row.project,
    role: row.project.userId === userId ? "owner" : row.memberRole!,
  }));
}

/**
 * Keyset pagination by ascending id over `listForMember`. `afterId` null
 * starts from the beginning. Returns at most `limit` rows; callers asking for
 * limit+1 detect "more". `onlyCuids`, when given, restricts the rows to those
 * cuids.
 */
export async function listForMemberAfterId(
  userId: string,
  afterId: number | null,
  limit: number,
  onlyCuids?: readonly string[] | null,
): Promise<ProjectWithRole[]> {
  const where = and(
    or(eq(projects.userId, userId), isNotNull(projectMembers.id)),
    afterId === null ? undefined : gt(projects.id, afterId),
    onlyCuids ? inArray(projects.cuid, [...onlyCuids]) : undefined,
  );

  const rows = await db
    .select({ project: projects, memberRole: projectMembers.role })
    .from(projects)
    .leftJoin(
      projectMembers,
      and(
        eq(projectMembers.projectId, projects.id),
        eq(projectMembers.userId, userId),
      ),
    )
    .where(where)
    .orderBy(projects.id)
    .limit(limit);
  return rows.map((row) => ({
    ...row.project,
    role: row.project.userId === userId ? "owner" : row.memberRole!,
  }));
}

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer): stamps `updatedAt`
 * to the current time for a project addressed by its internal numeric id.
 * Moved verbatim from the identical
 * `db.update(projects).set({ updatedAt: new Date() }).where(eq(projects.id,
 * projectId))` call inlined in
 * server/workers/processors/cwv-scheduled.ts — that processor already
 * resolved the project via `findProjectByIdAsSystem` (system context, no
 * user), so this taking a bare numeric id (not a userId-scoped lookup)
 * matches its only caller.
 */
export async function touchUpdatedAtById(projectId: number): Promise<void> {
  await db
    .update(projects)
    .set({ updatedAt: new Date() })
    .where(eq(projects.id, projectId));
}

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer): every project,
 * unscoped by user — moved verbatim from `db.query.projects.findMany()`,
 * duplicated identically in server/workers/lib/cron-scheduler.ts's
 * `scheduleWeeklyRenderingDetection`, `scheduleMonthlyCloudCwv` and
 * `scheduleMonthlyT2Derivation`. These are system cron fan-outs with no
 * per-request user to scope by — the equivalent of `asSystem(...)` at table
 * scope rather than single-row scope, so this is a plain `project.repo.ts`
 * method rather than routed through `project-unsafe.repo.ts` (which exists
 * only to back the single-row `findProjectByIdAsSystem` ownership-bypass
 * path, not table scans).
 */
export async function findAllForSystemFanout(): Promise<ProjectRow[]> {
  return db.select().from(projects);
}

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer): persists a detected
 * rendering mode for a project addressed by its internal numeric id. Moved
 * verbatim from the identical `db.update(projects).set({ renderingMode,
 * renderingDetectedAt, updatedAt }).where(eq(projects.id, projectId))` call
 * in server/workers/processors/rendering-detect.ts.
 */
export type RenderingModeUpdate = {
  renderingMode: string;
  renderingDetectedAt: Date;
  updatedAt: Date;
};

export async function findRenderingModeById(
  projectId: number,
): Promise<string | null> {
  const [row] = await db
    .select({ renderingMode: projects.renderingMode })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  return row?.renderingMode ?? null;
}

export async function updateRenderingModeById(
  projectId: number,
  values: RenderingModeUpdate,
): Promise<void> {
  await db
    .update(projects)
    .set(values)
    .where(eq(projects.id, projectId))
    .execute();
}

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer): the two per-project
 * SERP defaults, updated by their internal numeric id. Moved verbatim from
 * the identical `db.update(projects).set({ defaultSerpLocationCode,
 * defaultSerpLanguageCode }).where(eq(projects.id, project.id)).returning({
 * defaultSerpLocationCode: ..., defaultSerpLanguageCode: ... })` call in
 * server/api/projects/[cuid]/serp-defaults.patch.ts.
 */
export type SerpDefaultsRow = {
  defaultSerpLocationCode: number | null;
  defaultSerpLanguageCode: string | null;
};

export async function updateSerpDefaultsById(
  projectId: number,
  values: SerpDefaultsRow,
): Promise<SerpDefaultsRow | undefined> {
  const [updated] = await db
    .update(projects)
    .set(values)
    .where(eq(projects.id, projectId))
    .returning({
      defaultSerpLocationCode: projects.defaultSerpLocationCode,
      defaultSerpLanguageCode: projects.defaultSerpLanguageCode,
    });
  return updated;
}

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer): inserts a new
 * project row. Moved verbatim from the identical `db.insert(projects)
 * .values({ cuid, userId, name, rootUrl }).returning()` call in
 * server/api/projects/index.post.ts.
 */
export type NewProjectInsert = {
  cuid: string;
  userId: string;
  name: string;
  rootUrl: string;
  defaultSerpLocationCode?: number | null;
  defaultSerpLanguageCode?: string | null;
};

export async function insertProject(
  values: NewProjectInsert,
): Promise<ProjectRow[]> {
  return db.insert(projects).values(values).returning();
}

export type ProjectNotificationContextRow = {
  projectId: number;
  projectCuid: string;
  projectName: string;
  rootUrl: string;
  ownerEmail: string;
  ownerName: string;
  ownerLocale: "de" | "en" | null;
  /** The owner has not switched this project's mails off. */
  mailsEnabled: boolean;
};

/**
 * Every project with the address its ranking mail goes to.
 *
 * One query rather than a per-project owner lookup: both notification jobs
 * are single fan-out jobs over all projects (see the ranking-summary and
 * ranking-alerts processors), so the alternative is N round trips to `user`
 * for a join the planner does once.
 */
export async function listNotificationContexts(): Promise<
  ProjectNotificationContextRow[]
> {
  return db
    .select({
      projectId: projects.id,
      projectCuid: projects.cuid,
      projectName: projects.name,
      rootUrl: projects.rootUrl,
      ownerEmail: user.email,
      ownerName: user.name,
      ownerLocale: user.locale,
      mailsEnabled: projects.mailsEnabled,
    })
    .from(projects)
    .innerJoin(user, eq(projects.userId, user.id))
    .execute();
}

/** The project's own third-party profile addresses (normal form), `[]` when the project is gone. */
export async function findOwnProfileUrlsById(
  projectId: number,
): Promise<string[]> {
  const rows = await db
    .select({ ownProfileUrls: projects.ownProfileUrls })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  return rows[0]?.ownProfileUrls ?? [];
}

export async function updateGoogleBusinessNameById(
  projectId: number,
  name: string | null,
): Promise<void> {
  await db
    .update(projects)
    .set({ googleBusinessName: name })
    .where(eq(projects.id, projectId));
}

export async function updateOwnProfileUrlsById(
  projectId: number,
  urls: string[],
): Promise<void> {
  await db
    .update(projects)
    .set({ ownProfileUrls: urls })
    .where(eq(projects.id, projectId));
}

/**
 * Read-modify-write of the profile list under a row lock, so parallel changes
 * cannot overwrite each other. Returns the stored list.
 */
export async function changeOwnProfileUrlsById(
  projectId: number,
  change: (current: string[]) => string[],
): Promise<string[]> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .select({ ownProfileUrls: projects.ownProfileUrls })
      .from(projects)
      .where(eq(projects.id, projectId))
      .for("update");
    const next = change(rows[0]?.ownProfileUrls ?? []);
    await tx
      .update(projects)
      .set({ ownProfileUrls: next })
      .where(eq(projects.id, projectId));
    return next;
  });
}

export type ProjectTrackingContext = {
  userId: string;
  defaultSerpLocationCode: number | null;
  defaultSerpLanguageCode: string | null;
};

/**
 * Owner and SERP defaults of a project by internal id. Not an access check:
 * it answers "whose budget and whose defaults apply to writes on this
 * project", for service paths that already hold a resolved project id.
 */
export async function findTrackingContextById(
  projectId: number,
): Promise<ProjectTrackingContext | null> {
  const rows = await db
    .select({
      userId: projects.userId,
      defaultSerpLocationCode: projects.defaultSerpLocationCode,
      defaultSerpLanguageCode: projects.defaultSerpLanguageCode,
    })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  return rows[0] ?? null;
}

/** Root URL of a project by internal id; null for a project that is gone. */
export async function findRootUrlById(
  projectId: number,
): Promise<string | null> {
  const rows = await db
    .select({ rootUrl: projects.rootUrl })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  return rows[0]?.rootUrl ?? null;
}

/**
 * Identity (cuid and name) of projects by internal id, for admin views that
 * list ids from the cost rollups. A deleted project is simply absent.
 */
export async function listIdentityByIds(
  ids: number[],
): Promise<{ id: number; cuid: string; name: string }[]> {
  if (ids.length === 0) return [];
  return db
    .select({ id: projects.id, cuid: projects.cuid, name: projects.name })
    .from(projects)
    .where(inArray(projects.id, ids));
}

export type BacklinkArchiveInterval = "off" | "weekly" | "daily";

/**
 * Sets the archive interval and raises the version. With `expectedVersion` the
 * write happens only when nobody changed the interval since it was read, and
 * the answer says whether it did; without it the write always happens (the way
 * to switch the archive off while a request for turning it on is still running).
 */
export async function updateBacklinkArchiveIntervalById(
  projectId: number,
  interval: BacklinkArchiveInterval,
  expectedVersion?: number,
): Promise<boolean> {
  const rows = await db
    .update(projects)
    .set({
      backlinkArchiveInterval: interval,
      backlinkArchiveVersion: sql`${projects.backlinkArchiveVersion} + 1`,
    })
    .where(
      and(
        eq(projects.id, projectId),
        expectedVersion === undefined
          ? undefined
          : eq(projects.backlinkArchiveVersion, expectedVersion),
      ),
    )
    .returning({ id: projects.id });
  return rows.length > 0;
}

/** Projects that record their backlink figures (RANKH-54): the cron's candidates, `interval` not `off`. */
export async function listWithBacklinkArchive(): Promise<
  {
    id: number;
    cuid: string;
    rootUrl: string;
    interval: BacklinkArchiveInterval;
  }[]
> {
  const rows = await db
    .select({
      id: projects.id,
      cuid: projects.cuid,
      rootUrl: projects.rootUrl,
      interval: projects.backlinkArchiveInterval,
    })
    .from(projects)
    .where(ne(projects.backlinkArchiveInterval, "off"));
  return rows;
}

/** Switches a project's mails on or off. False when the project is gone. */
export async function setMailsEnabled(
  projectId: number,
  mailsEnabled: boolean,
): Promise<boolean> {
  const rows = await db
    .update(projects)
    .set({ mailsEnabled })
    .where(eq(projects.id, projectId))
    .returning({ id: projects.id });
  return rows.length > 0;
}
