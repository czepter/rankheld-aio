import { eq } from "drizzle-orm";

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
