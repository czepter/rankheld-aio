import { inArray, sql } from "drizzle-orm";

import { db } from "#server/db";
import { instanceSettings } from "#server/db/schema.postgres";

export type InstanceSettingRow = typeof instanceSettings.$inferSelect;

/** The stored rows of the given keys. A missing key has no row. */
export async function findByKeys(
  keys: string[],
): Promise<InstanceSettingRow[]> {
  if (keys.length === 0) return [];
  return db
    .select()
    .from(instanceSettings)
    .where(inArray(instanceSettings.key, keys));
}

/** Writes every entry in one statement; `updatedBy` is the admin who did it. */
export async function upsertMany(
  entries: { key: string; value: unknown }[],
  updatedBy: string | null,
): Promise<void> {
  if (entries.length === 0) return;
  await db
    .insert(instanceSettings)
    .values(
      entries.map((entry) => ({
        key: entry.key,
        // A JSON `null` ("no limit") is a value, not SQL NULL, which the
        // column refuses; send the JSON text and let Postgres cast it.
        value: sql`${JSON.stringify(entry.value)}::jsonb`,
        updatedBy,
      })),
    )
    .onConflictDoUpdate({
      target: instanceSettings.key,
      set: {
        value: sql`excluded.value`,
        updatedBy: sql`excluded.updated_by`,
        updatedAt: sql`now()`,
      },
    });
}
