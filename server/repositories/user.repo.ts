import {
  and,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  like,
  or,
} from "drizzle-orm";

import { db } from "#server/db";
import { user } from "#server/db/schema.postgres";

export type AdminUserRow = {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  role: string;
  bannedAt: Date | null;
  createdAt: Date;
};

const SELECTION = {
  id: user.id,
  name: user.name,
  email: user.email,
  emailVerified: user.emailVerified,
  role: user.role,
  bannedAt: user.bannedAt,
  createdAt: user.createdAt,
};

/**
 * Returns `null`, not `undefined`, for not-found — see the same note on
 * serp-keyword.repo.ts's `findById`. `| null` is this codebase's majority
 * idiom (gsc-connection.repo.ts, page.repo.ts); these two were the outliers.
 */
export async function findById(id: string): Promise<AdminUserRow | null> {
  const [row] = await db
    .select(SELECTION)
    .from(user)
    .where(eq(user.id, id))
    .limit(1);
  return row ?? null;
}

/** The names of these accounts, in no particular order. */
export async function findNamesByIds(
  ids: readonly string[],
): Promise<{ id: string; name: string }[]> {
  if (ids.length === 0) return [];
  return db
    .select({ id: user.id, name: user.name })
    .from(user)
    .where(inArray(user.id, [...ids]));
}

/** Those of `ids` that are instance admins and not banned. */
export async function findActiveAdminIds(
  ids: readonly string[],
): Promise<string[]> {
  if (ids.length === 0) return [];
  const rows = await db
    .select({ id: user.id })
    .from(user)
    .where(
      and(
        inArray(user.id, [...ids]),
        eq(user.role, "admin"),
        isNull(user.bannedAt),
      ),
    );
  return rows.map((row) => row.id);
}

export type UserUpdateFields = {
  name?: string;
  email?: string;
  role?: "user" | "admin";
  bannedAt?: Date | null;
  updatedAt: Date;
};

export async function updateById(
  id: string,
  fields: UserUpdateFields,
): Promise<void> {
  await db.update(user).set(fields).where(eq(user.id, id));
}

export async function deleteById(id: string): Promise<{ id: string }[]> {
  return db.delete(user).where(eq(user.id, id)).returning({ id: user.id });
}

export type UserVerificationRow = {
  name: string;
  email: string;
  emailVerified: boolean;
  locale: "de" | "en" | null;
};

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer): the fields
 * server/api/resend-verification.post.ts needs to decide whether to
 * (re)send a verification email. Moved verbatim from the identical
 * `db.select({ name: userTable.name, email: userTable.email, emailVerified:
 * userTable.emailVerified, locale: userTable.locale }).from(userTable)
 * .where(eq(userTable.email, email)).limit(1)` call.
 */
export async function findByEmailForVerification(
  email: string,
): Promise<UserVerificationRow | undefined> {
  const rows = await db
    .select({
      name: user.name,
      email: user.email,
      emailVerified: user.emailVerified,
      locale: user.locale,
    })
    .from(user)
    .where(eq(user.email, email))
    .limit(1);
  return rows[0];
}

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer): a user's id by
 * email, for server/api/dev/auto-login.post.ts. Moved verbatim from that
 * adapter's inline `db.select({ id: schema.user.id }).from(schema.user)
 * .where(eq(schema.user.email, DEV_LOGIN_EMAIL)).limit(1)` call.
 */
export async function findByEmail(
  email: string,
): Promise<{ id: string } | undefined> {
  const rows = await db
    .select({ id: user.id })
    .from(user)
    .where(eq(user.email, email))
    .limit(1);
  return rows[0];
}

/**
 * User counts for the admin dashboard / MCP `admin_get_stats` tool. Split out
 * of server/utils/admin-stats.ts (spec 5.1) — that module held raw Drizzle
 * behind a name that read like a service import at its four call sites.
 *
 * The three counts run concurrently, as they did inline, and each returns 0
 * rather than undefined when the aggregate row is missing.
 */
export async function countsForAdminStats(since: Date): Promise<{
  total: number;
  verified: number;
  createdSince: number;
}> {
  const [total, verified, createdSince] = await Promise.all([
    db.select({ c: count() }).from(user),
    db.select({ c: count() }).from(user).where(eq(user.emailVerified, true)),
    db.select({ c: count() }).from(user).where(gte(user.createdAt, since)),
  ]);

  return {
    total: total[0]?.c ?? 0,
    verified: verified[0]?.c ?? 0,
    createdSince: createdSince[0]?.c ?? 0,
  };
}

export type ListForAdminParams = {
  page: number;
  pageSize: number;
  search?: string;
};

/**
 * One page of users for the admin listing, newest first, plus the total count
 * under the same filter. Split out of server/utils/admin-stats.ts (spec 5.1);
 * the `LIKE %search%` on email/name, the ordering and the offset paging are
 * unchanged. Date -> epoch-ms conversion stayed in the service, since that is
 * response shaping rather than persistence.
 */
export async function listForAdmin({
  page,
  pageSize,
  search,
}: ListForAdminParams): Promise<{ rows: AdminUserRow[]; total: number }> {
  const trimmedSearch = search?.trim();
  const whereClause = trimmedSearch
    ? or(
        like(user.email, `%${trimmedSearch}%`),
        like(user.name, `%${trimmedSearch}%`),
      )
    : undefined;

  const [rows, total] = await Promise.all([
    db
      .select(SELECTION)
      .from(user)
      .where(whereClause)
      .orderBy(desc(user.createdAt))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ c: count() }).from(user).where(whereClause),
  ]);

  return { rows, total: total[0]?.c ?? 0 };
}

/**
 * Total number of user rows. Split out of the Better Auth `user.create.after`
 * hook in server/utils/auth.ts (spec 5.1), which counted by selecting every
 * id and reading `.length`.
 */
export async function countAll(): Promise<number> {
  const [row] = await db.select({ c: count() }).from(user);
  return row?.c ?? 0;
}

/** Promote one user to the admin role. Split out of the same hook. */
export async function promoteToAdmin(id: string): Promise<void> {
  await db.update(user).set({ role: "admin" }).where(eq(user.id, id));
}

/**
 * Whether a user is soft-banned, and `null` when the user does not exist.
 * Split out of the Better Auth `session.create.before` hook, which refuses a
 * new session for a banned user.
 */
export async function findBannedAtById(id: string): Promise<Date | null> {
  const rows = await db
    .select({ bannedAt: user.bannedAt })
    .from(user)
    .where(eq(user.id, id))
    .limit(1);
  return rows[0]?.bannedAt ?? null;
}

export type AdminRecipientRow = {
  email: string;
  name: string;
  locale: "de" | "en" | null;
};

/** Admins who can receive mail: not banned and with a verified address. */
export async function listAdminRecipients(): Promise<AdminRecipientRow[]> {
  return db
    .select({ email: user.email, name: user.name, locale: user.locale })
    .from(user)
    .where(
      and(
        eq(user.role, "admin"),
        isNull(user.bannedAt),
        eq(user.emailVerified, true),
      ),
    );
}
