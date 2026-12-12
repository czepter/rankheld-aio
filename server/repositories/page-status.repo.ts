import { eq } from "drizzle-orm";

import { db } from "#server/db";
import { pages } from "#server/db/schema.postgres";

export type PageStatusRow = {
  url: string;
  statusCode: number | null;
  lastStatusCheckAt: Date | null;
};

/**
 * The address, last measured status and check time of every page of a project,
 * in one query. The fix list of the backlink tables matches them with the
 * provider's addresses in memory (the two never agree on scheme, `www.`,
 * trailing slash or percent-encoding, so no SQL equality can join them).
 */
export async function listStatusByProject(
  projectId: number,
): Promise<PageStatusRow[]> {
  return db
    .select({
      url: pages.url,
      statusCode: pages.statusCode,
      lastStatusCheckAt: pages.lastStatusCheckAt,
    })
    .from(pages)
    .where(eq(pages.projectId, projectId))
    .execute();
}
