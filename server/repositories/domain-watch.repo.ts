import { eq, ne } from "drizzle-orm";

import { db } from "#server/db";
import { domainWatches, projects, user } from "#server/db/schema.postgres";
import type { DomainWatchInterval } from "~~/shared/utils/domain-metrics";

export async function findInterval(
  projectId: number,
): Promise<DomainWatchInterval> {
  const [row] = await db
    .select({ interval: domainWatches.interval })
    .from(domainWatches)
    .where(eq(domainWatches.projectId, projectId));
  return row?.interval ?? "off";
}

export async function setInterval(
  projectId: number,
  interval: DomainWatchInterval,
): Promise<void> {
  await db
    .insert(domainWatches)
    .values({ projectId, interval })
    .onConflictDoUpdate({
      target: domainWatches.projectId,
      set: { interval, updatedAt: new Date() },
    });
}

/** Every watched project, with who reads its mail. */
export async function listWatched(): Promise<
  { projectId: number; cuid: string; interval: DomainWatchInterval }[]
> {
  return db
    .select({
      projectId: domainWatches.projectId,
      cuid: projects.cuid,
      interval: domainWatches.interval,
    })
    .from(domainWatches)
    .innerJoin(projects, eq(projects.id, domainWatches.projectId))
    .where(ne(domainWatches.interval, "off"));
}

export async function findNotificationContext(projectId: number) {
  const [row] = await db
    .select({
      projectCuid: projects.cuid,
      projectName: projects.name,
      ownerEmail: user.email,
      ownerLocale: user.locale,
      mailsEnabled: projects.mailsEnabled,
    })
    .from(projects)
    .innerJoin(user, eq(user.id, projects.userId))
    .where(eq(projects.id, projectId));
  return row ?? null;
}
