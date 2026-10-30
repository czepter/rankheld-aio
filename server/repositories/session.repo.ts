import { eq } from "drizzle-orm";

import { db } from "#server/db";
import { session } from "#server/db/schema.postgres";

/** Deletes every Better Auth session row for a user (signs them out everywhere). */
export async function deleteByUserId(userId: string): Promise<void> {
  await db.delete(session).where(eq(session.userId, userId));
}
