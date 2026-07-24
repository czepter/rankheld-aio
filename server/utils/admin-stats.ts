import { count, desc, eq, gte, like, or } from "drizzle-orm";

import { db, schema } from "~~/server/db";
import {
  getDataForSeoSpendSummary,
  type DataForSeoSpendSummary,
} from "~~/server/utils/dataforseo-admin";

export type AdminStats = {
  totalUsers: number;
  verifiedUsers: number;
  signupsToday: number;
};

/**
 * Aggregate user counts for the admin dashboard/MCP `admin_get_stats` tool.
 * Extracted from `server/api/admin/stats.get.ts` (Task 11) so the endpoint
 * and the MCP tool share one implementation.
 */
export async function getAdminStats(): Promise<AdminStats> {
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
}

export type AdminUserRow = {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  role: string;
  bannedAt: number | null;
  createdAt: number;
};

export type ListAdminUsersParams = {
  page: number;
  pageSize: number;
  search?: string;
};

export type ListAdminUsersResult = {
  rows: AdminUserRow[];
  total: number;
  page: number;
  pageSize: number;
};

/**
 * Paginated user listing for the admin dashboard/MCP `admin_list_users` tool.
 * Extracted from `server/api/admin/users/index.get.ts` (Task 11); the
 * endpoint's response shape (rows/total/page/pageSize, epoch-ms dates) is
 * preserved so extraction does not change endpoint behavior.
 */
export async function listAdminUsers({
  page,
  pageSize,
  search,
}: ListAdminUsersParams): Promise<ListAdminUsersResult> {
  const trimmedSearch = search?.trim();
  const whereClause = trimmedSearch
    ? or(
        like(schema.user.email, `%${trimmedSearch}%`),
        like(schema.user.name, `%${trimmedSearch}%`),
      )
    : undefined;

  const [rowsQ, totalQ] = await Promise.all([
    db
      .select({
        id: schema.user.id,
        name: schema.user.name,
        email: schema.user.email,
        emailVerified: schema.user.emailVerified,
        role: schema.user.role,
        bannedAt: schema.user.bannedAt,
        createdAt: schema.user.createdAt,
      })
      .from(schema.user)
      .where(whereClause)
      .orderBy(desc(schema.user.createdAt))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ c: count() }).from(schema.user).where(whereClause),
  ]);

  return {
    rows: rowsQ.map((r) => ({
      ...r,
      bannedAt: r.bannedAt ? r.bannedAt.getTime() : null,
      createdAt: r.createdAt.getTime(),
    })),
    total: totalQ[0]?.c ?? 0,
    page,
    pageSize,
  };
}

/**
 * DataForSEO usage status for the admin dashboard/MCP `admin_dataforseo_status`
 * tool. There is no live "account balance" call against DataForSEO in this
 * codebase (see `server/api/admin/dataforseo/spend.get.ts`); the closest
 * concept is the internally-tracked spend summary (today/month/trend), so
 * that is what this reuses.
 */
export async function getDataForSeoStatus(): Promise<DataForSeoSpendSummary> {
  return getDataForSeoSpendSummary();
}
