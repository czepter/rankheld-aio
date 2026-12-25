import {
  authDatabaseAdapter,
  deferUntilAuthCommit,
} from "#server/repositories/auth-adapter.repo";
import * as userRepo from "#server/repositories/user.repo";

/**
 * What server/utils/auth.ts needs from the persistence layer, and nothing
 * else.
 *
 * auth.ts is a framework singleton rather than a service — adapters import it
 * for `auth.api.getSession`, which is an adapter concern — so it sits in
 * server/utils and is covered by the adapter layering rule. That rule bans
 * importing repositories directly (adapters call services, services call
 * repositories), and it is right to: the two Better Auth database hooks below
 * are business rules, not session parsing.
 *
 * So they live here, and auth.ts imports one service instead of two
 * repositories. No exemption was needed to make the rule pass, which is the
 * test of whether a rule is describing the architecture or fighting it.
 */

/**
 * The Drizzle adapter Better Auth needs. Better Auth owns its four tables end
 * to end, so the handle itself is irreducible; it comes from the repository
 * layer, where a database handle belongs.
 */
export function authDatabase() {
  return authDatabaseAdapter();
}

/** Sends a sign-up mail only once the account is committed. */
export function afterSignUpCommit(work: () => Promise<void>): Promise<void> {
  return deferUntilAuthCommit(work);
}

/**
 * First-user-becomes-admin promotion, run after Better Auth creates a user.
 *
 * The race window between the count and the update is tiny and only matters
 * at first deploy. Deploy privately, register the admin, then expose the app.
 */
export async function promoteFirstUserToAdmin(userId: string): Promise<void> {
  if ((await userRepo.countAll()) === 1) {
    await userRepo.promoteToAdmin(userId);
  }
}

/**
 * Soft-ban gate, run before Better Auth creates a session. Throws to refuse
 * the session — Better Auth turns a throwing `before` hook into a failed
 * sign-in, which is the intended effect.
 */
export async function assertUserNotBanned(userId: string): Promise<void> {
  if (await userRepo.findBannedAtById(userId)) {
    throw new Error("User is banned");
  }
}
