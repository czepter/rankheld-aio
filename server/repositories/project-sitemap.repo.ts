import { and, eq } from "drizzle-orm";

import { db } from "#server/db";
import { projectSitemaps } from "#server/db/schema.postgres";

export type ProjectSitemapRow = typeof projectSitemaps.$inferSelect;

/** What the user decided about a sitemap; see the table's own comment. */
export type SitemapOrigin = "detected" | "manual";
export type SitemapState = "active" | "ignored" | "removed";

/** Every sitemap a project's user added, ignored or removed. */
export async function findByProjectId(
  projectId: number,
): Promise<ProjectSitemapRow[]> {
  return db
    .select()
    .from(projectSitemaps)
    .where(eq(projectSitemaps.projectId, projectId))
    .orderBy(projectSitemaps.url);
}

/**
 * Add a sitemap by hand. A sitemap that already has a row (ignored, removed,
 * or added before) becomes an active manual one again, so adding what was
 * removed is how it comes back.
 */
export async function upsertManual(
  projectId: number,
  url: string,
): Promise<void> {
  await db
    .insert(projectSitemaps)
    .values({ projectId, url, origin: "manual", state: "active" })
    .onConflictDoUpdate({
      target: [projectSitemaps.projectId, projectSitemaps.url],
      set: { origin: "manual", state: "active", updatedAt: new Date() },
    });
}

/**
 * Set the state of a sitemap the crawler found. Going back to `active` drops
 * the row of a detected sitemap, because no row already means "as usual"; a
 * manual one keeps its row, which is what keeps it in the list.
 */
export async function setState(
  projectId: number,
  url: string,
  state: SitemapState,
): Promise<void> {
  if (state === "active") {
    const [row] = await db
      .select({ origin: projectSitemaps.origin })
      .from(projectSitemaps)
      .where(
        and(
          eq(projectSitemaps.projectId, projectId),
          eq(projectSitemaps.url, url),
        ),
      );
    if (!row) return;
    if (row.origin === "detected") {
      await db
        .delete(projectSitemaps)
        .where(
          and(
            eq(projectSitemaps.projectId, projectId),
            eq(projectSitemaps.url, url),
          ),
        );
      return;
    }
  }

  await db
    .insert(projectSitemaps)
    .values({ projectId, url, origin: "detected", state })
    .onConflictDoUpdate({
      target: [projectSitemaps.projectId, projectSitemaps.url],
      set: { state, updatedAt: new Date() },
    });
}
