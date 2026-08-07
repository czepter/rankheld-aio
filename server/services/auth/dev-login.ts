import * as userRepo from "#server/repositories/user.repo";

/**
 * Service layer for server/api/dev/auto-login.post.ts (sub-project 5,
 * workers-onto-service-layer). Dev-only lookup of the fixed local dev
 * account's id by email — the adapter's `import.meta.dev` guard, not this
 * function, is what keeps the route unreachable in production.
 */
export async function findDevLoginUserId(
  email: string,
): Promise<string | null> {
  const row = await userRepo.findByEmail(email);
  return row?.id ?? null;
}
