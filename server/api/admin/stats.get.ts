import { count, eq, gte } from "drizzle-orm";

import { db, schema } from "~~/server/db";
import { requireAdmin } from "~~/server/utils/require-admin";

export default defineEventHandler(async (event) => {
  await requireAdmin(event);

  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);

  const [total, verified, today] = await Promise.all([
    db.select({ c: count() }).from(schema.user),
    db
      .select({ c: count() })
      .from(schema.user)
      .where(eq(schema.user.emailVerified, true)),
    db
      .select({ c: count() })
      .from(schema.user)
      .where(gte(schema.user.createdAt, startOfToday)),
  ]);

  return {
    totalUsers: total[0]?.c ?? 0,
    verifiedUsers: verified[0]?.c ?? 0,
    signupsToday: today[0]?.c ?? 0,
  };
});
