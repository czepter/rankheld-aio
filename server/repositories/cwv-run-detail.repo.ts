import { and, eq } from "drizzle-orm";

import { db } from "#server/db";
import { cwvRunDetails } from "#server/db/schema.postgres";

import type { LighthouseDevice } from "~~/shared/types/lighthouse";

export type CwvRunDetailRow = typeof cwvRunDetails.$inferSelect;
export type CwvRunDetailInput = typeof cwvRunDetails.$inferInsert;

/** The latest successful run replaces the one before it. */
export async function upsert(values: CwvRunDetailInput): Promise<void> {
  await db
    .insert(cwvRunDetails)
    .values(values)
    .onConflictDoUpdate({
      target: [cwvRunDetails.pageId, cwvRunDetails.device],
      set: {
        projectId: values.projectId,
        runCuid: values.runCuid,
        capturedAt: values.capturedAt,
        failedAudits: values.failedAudits,
      },
    });
}

export async function find(
  projectId: number,
  pageId: number,
  device: LighthouseDevice,
): Promise<CwvRunDetailRow | null> {
  const rows = await db
    .select()
    .from(cwvRunDetails)
    .where(
      and(
        eq(cwvRunDetails.projectId, projectId),
        eq(cwvRunDetails.pageId, pageId),
        eq(cwvRunDetails.device, device),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}
