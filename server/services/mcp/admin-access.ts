import * as userRepo from "#server/repositories/user.repo";

/**
 * Whether `userId` may currently operate the admin MCP: the account exists,
 * holds the `admin` role and is not banned.
 *
 * Evaluated on EVERY admin MCP request, not just when the token is minted. An
 * OAuth access token (15 min) and its refresh token (30 days) outlive the
 * role they were issued under, so demoting or banning an operator has to take
 * effect on their very next call rather than whenever the token expires.
 */
export async function isActiveAdminUser(userId: string): Promise<boolean> {
  const row = await userRepo.findById(userId);
  return Boolean(row && row.role === "admin" && !row.bannedAt);
}

/** Whether `userId` still exists and is not banned (any role). */
export async function isActiveUser(userId: string): Promise<boolean> {
  const row = await userRepo.findById(userId);
  return Boolean(row && !row.bannedAt);
}
