import { eq, sql } from "drizzle-orm";

import { db } from "#server/db";
import { shownAsNote } from "#server/repositories/annotation.repo";
import {
  gscConnections,
  pages,
  performanceAnnotations,
  projectGscProperties,
  projects,
  sitemapFetchEvents,
  syncEvents,
  trackedKeywords,
} from "#server/db/schema.postgres";
import type { SetupFacts } from "~~/shared/utils/project-setup-checklist";

/**
 * The facts behind a project's setup checklist, in ONE statement: a single
 * row from `projects`, left-joined to its (at most one) GSC property and that
 * property's connection, plus scalar `EXISTS` subqueries for the rest.
 *
 * It spans seven tables and fits no single-table repository (same reason as
 * gsc-sync.repo.ts). It returns booleans only, so there is no timestamp to
 * decode.
 *
 * Two details carry the correctness:
 *
 * - `hasSyncError` is scoped to THIS project's property id. `sync_events`
 *   also receives `type = 'error'` rows without any property (Core Web
 *   Vitals), and those must not turn "first data" into "needs attention" on a
 *   fresh project. It sits in a `CASE WHEN last_sync_at IS NULL` so it only
 *   runs for projects that have not synced yet; a property that was deleted
 *   and re-created has a new id, so its old errors no longer count.
 * - `hasOkSitemap` only looks at `fetch_status = 'ok'` rows newer than
 *   `sitemapSince`: `sitemap_fetch_events` is a 7-day-chunked hypertable and
 *   an unbounded scan across every chunk is the shape that has exhausted
 *   memory elsewhere (see sitemap-event.repo.ts).
 */
export async function findSetupFactsByProjectId(
  projectId: number,
  sitemapSince: Date,
): Promise<SetupFacts | null> {
  const since = sitemapSince.toISOString();

  const rows = await db
    .select({
      hasProperty: sql<boolean>`${projectGscProperties.id} is not null`,
      hasConnection: sql<boolean>`${gscConnections.id} is not null`,
      reauthRequired: sql<boolean>`${gscConnections.reauthRequiredAt} is not null`,
      hasSynced: sql<boolean>`${projectGscProperties.lastSyncAt} is not null`,
      hasSyncError: sql<boolean>`case
        when ${projectGscProperties.id} is not null
          and ${projectGscProperties.lastSyncAt} is null
        then exists (
          select 1 from ${syncEvents}
          where ${syncEvents.projectId} = ${projects.id}
            and ${syncEvents.projectGscPropertyId} = ${projectGscProperties.id}
            and ${syncEvents.type} = 'error'
        )
        else false
      end`,
      hasActiveKeyword: sql<boolean>`exists (
        select 1 from ${trackedKeywords}
        where ${trackedKeywords.projectId} = ${projects.id}
          and ${trackedKeywords.active} = true
      )`,
      hasPages: sql<boolean>`exists (
        select 1 from ${pages}
        where ${pages.projectId} = ${projects.id}
      )`,
      hasOkSitemap: sql<boolean>`exists (
        select 1 from ${sitemapFetchEvents}
        where ${sitemapFetchEvents.projectId} = ${projects.id}
          and ${sitemapFetchEvents.fetchStatus} = 'ok'
          and ${sitemapFetchEvents.capturedAt} >= ${since}::timestamptz
      )`,
      hasAnnotation: sql<boolean>`exists (
        select 1 from ${performanceAnnotations}
        where ${performanceAnnotations.projectId} = ${projects.id}
          and ${shownAsNote}
      )`,
    })
    .from(projects)
    .leftJoin(
      projectGscProperties,
      eq(projectGscProperties.projectId, projects.id),
    )
    .leftJoin(
      gscConnections,
      eq(gscConnections.id, projectGscProperties.gscConnectionId),
    )
    .where(eq(projects.id, projectId))
    .limit(1);

  return rows[0] ?? null;
}
