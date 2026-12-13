import * as userRepo from "#server/repositories/user.repo";
import {
  getDataForSeoSpendSummary,
  type DataForSeoSpendSummary,
} from "#server/services/admin/dataforseo";
import { getProviderCosts } from "#server/services/admin/provider-costs";

/**
 * Split out of server/utils/admin-stats.ts (spec 5.1), which held raw Drizzle
 * behind a name that read exactly like a service import at all four of its
 * call sites — the blind spot the layering rule was extended to cover. The
 * queries moved to server/repositories/user.repo.ts; every response shape
 * below (including the epoch-ms date conversion, which is presentation, not
 * persistence) is unchanged, because two adapters and an MCP tool depend on
 * it byte-for-byte.
 */

export type AdminStats = {
  totalUsers: number;
  verifiedUsers: number;
  signupsToday: number;
};

/**
 * Aggregate user counts for the admin dashboard / MCP `admin_get_stats` tool.
 *
 * "Today" is host-local midnight, via `setHours(0,0,0,0)` — preserved from the
 * original rather than corrected to UTC. This codebase has already had one bug
 * from mixing host-local and UTC clocks (see the note in
 * server/services/cache/warm-payload.ts), so changing it is a decision to take
 * deliberately and not as a side effect of moving the code.
 */
export async function getAdminStats(): Promise<AdminStats> {
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);

  const counts = await userRepo.countsForAdminStats(startOfToday);

  return {
    totalUsers: counts.total,
    verifiedUsers: counts.verified,
    signupsToday: counts.createdSince,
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
 * Paginated user listing for the admin dashboard / MCP `admin_list_users`
 * tool. The response shape (rows/total/page/pageSize, epoch-ms dates) is
 * preserved exactly.
 */
export async function listAdminUsers({
  page,
  pageSize,
  search,
}: ListAdminUsersParams): Promise<ListAdminUsersResult> {
  const { rows, total } = await userRepo.listForAdmin({
    page,
    pageSize,
    search,
  });

  return {
    rows: rows.map((row) => ({
      ...row,
      bannedAt: row.bannedAt ? row.bannedAt.getTime() : null,
      createdAt: row.createdAt.getTime(),
    })),
    total,
    page,
    pageSize,
  };
}

/**
 * DataForSEO usage status for the admin dashboard / MCP
 * `admin_dataforseo_status` tool. There is no live "account balance" call
 * against DataForSEO in this codebase (see
 * server/api/admin/dataforseo/spend.get.ts); the closest concept is the
 * internally-tracked spend summary (today/month/trend), so that is what this
 * reuses.
 */
export type DataForSeoStatus = DataForSeoSpendSummary & {
  /** This month, per feature: what the provider billed and what projects were charged. */
  byFeature: {
    feature: string;
    actualUsd: number;
    chargedUsd: number;
    marginUsd: number;
  }[];
  /** This month, per project: the charged amount. Deleted projects are one row. */
  byProject: {
    projectCuid: string | null;
    name: string | null;
    deleted: boolean;
    chargedUsd: number;
  }[];
  /** What the instance paid the provider this month. */
  actualUsd: number;
  /** Charged minus the actual cost of project entries this month. */
  marginUsd: number;
};

export async function getDataForSeoStatus(): Promise<DataForSeoStatus> {
  const [summary, costs] = await Promise.all([
    getDataForSeoSpendSummary(),
    getProviderCosts("month"),
  ]);
  return {
    ...summary,
    byFeature: costs.byFeature.map((row) => ({
      feature: row.feature,
      actualUsd: row.actualUsd,
      chargedUsd: row.chargedUsd,
      marginUsd: row.marginUsd,
    })),
    byProject: costs.projects.map((row) => ({
      projectCuid: row.projectCuid,
      name: row.name,
      deleted: row.deleted,
      chargedUsd: row.chargedUsd,
    })),
    actualUsd: costs.actualUsd,
    marginUsd: costs.marginUsd,
  };
}
