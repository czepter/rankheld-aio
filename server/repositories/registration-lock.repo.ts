import { sql } from "drizzle-orm";

import { db } from "#server/db";

/**
 * Held until the surrounding transaction ends, so two sign-ups on an empty
 * instance cannot both count themselves as the first account.
 */
export async function lockFirstAccount(): Promise<void> {
  await db.execute(
    sql`select pg_advisory_xact_lock(hashtext('registration:first-account'))`,
  );
}
