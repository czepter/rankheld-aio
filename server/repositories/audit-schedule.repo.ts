import { and, eq, lte } from "drizzle-orm";

import { db } from "#server/db";
import { auditSchedules, projects, user } from "#server/db/schema.postgres";

export type AuditScheduleRow = typeof auditSchedules.$inferSelect;

export async function findByProject(
  projectId: number,
): Promise<AuditScheduleRow | null> {
  const rows = await db
    .select()
    .from(auditSchedules)
    .where(eq(auditSchedules.projectId, projectId))
    .limit(1);
  return rows[0] ?? null;
}

export async function upsert(
  values: typeof auditSchedules.$inferInsert,
): Promise<AuditScheduleRow> {
  const rows = await db
    .insert(auditSchedules)
    .values(values)
    .onConflictDoUpdate({
      target: auditSchedules.projectId,
      set: { ...values, updatedAt: new Date() },
    })
    .returning();
  return rows[0]!;
}

export async function listDue(
  now: Date,
): Promise<(AuditScheduleRow & { projectCuid: string })[]> {
  const rows = await db
    .select({ schedule: auditSchedules, projectCuid: projects.cuid })
    .from(auditSchedules)
    .innerJoin(projects, eq(projects.id, auditSchedules.projectId))
    .where(
      and(eq(auditSchedules.enabled, true), lte(auditSchedules.nextRunAt, now)),
    );
  return rows.map(({ schedule, projectCuid }) => ({
    ...schedule,
    projectCuid,
  }));
}

export async function markTried(
  projectId: number,
  values: {
    nextRunAt: Date;
    lastSkipReason: string | null;
    lastSkippedAt: Date | null;
  },
): Promise<void> {
  await db
    .update(auditSchedules)
    .set({ ...values, updatedAt: new Date() })
    .where(eq(auditSchedules.projectId, projectId));
}

/** Whether a project's schedule mails, and who would read it. */
export async function findNotificationContext(projectId: number) {
  const rows = await db
    .select({
      notifyOnNewCritical: auditSchedules.notifyOnNewCritical,
      notifyOnWorsening: auditSchedules.notifyOnWorsening,
      projectCuid: projects.cuid,
      projectName: projects.name,
      ownerEmail: user.email,
      ownerLocale: user.locale,
      mailsEnabled: projects.mailsEnabled,
    })
    .from(auditSchedules)
    .innerJoin(projects, eq(projects.id, auditSchedules.projectId))
    .innerJoin(user, eq(user.id, projects.userId))
    .where(eq(auditSchedules.projectId, projectId))
    .limit(1);
  return rows[0] ?? null;
}
