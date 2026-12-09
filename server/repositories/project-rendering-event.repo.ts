import { and, asc, eq, gte } from "drizzle-orm";

import { db } from "#server/db";
import { projectRenderingEvents } from "#server/db/schema.postgres";

export type RenderingEventRow = {
  capturedMs: number;
  renderingMode: string;
  previousMode: string | null;
};

export async function insert(values: {
  projectId: number;
  capturedAt: Date;
  renderingMode: string;
  previousMode: string | null;
}): Promise<void> {
  await db.insert(projectRenderingEvents).values(values);
}

/** The project's rendering changes since `since`, oldest first. */
export async function listSince(
  projectId: number,
  since: Date,
): Promise<RenderingEventRow[]> {
  const rows = await db
    .select()
    .from(projectRenderingEvents)
    .where(
      and(
        eq(projectRenderingEvents.projectId, projectId),
        gte(projectRenderingEvents.capturedAt, since),
      ),
    )
    .orderBy(asc(projectRenderingEvents.capturedAt));
  return rows.map((row) => ({
    capturedMs: row.capturedAt.getTime(),
    renderingMode: row.renderingMode,
    previousMode: row.previousMode,
  }));
}
