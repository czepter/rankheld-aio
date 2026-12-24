import { eq } from "drizzle-orm";

import { db } from "#server/db";
import {
  pages,
  projectGscProperties,
  projects,
} from "#server/db/schema.postgres";

/** Whether the rows a queue job names are still there. */

export async function projectExists(id: number): Promise<boolean> {
  const rows = await db
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.id, id))
    .limit(1);
  return rows.length > 0;
}

export async function gscPropertyExists(id: number): Promise<boolean> {
  const rows = await db
    .select({ id: projectGscProperties.id })
    .from(projectGscProperties)
    .where(eq(projectGscProperties.id, id))
    .limit(1);
  return rows.length > 0;
}

export async function pageExists(id: number): Promise<boolean> {
  const rows = await db
    .select({ id: pages.id })
    .from(pages)
    .where(eq(pages.id, id))
    .limit(1);
  return rows.length > 0;
}
