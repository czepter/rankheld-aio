import * as mcpApiKeyRepo from "#server/repositories/mcp-api-key.repo";
import * as mcpOauthRepo from "#server/repositories/mcp-oauth.repo";
import * as sessionRepo from "#server/repositories/session.repo";
import * as userRepo from "#server/repositories/user.repo";
import { ServiceError } from "#server/services/errors";

export type AdminUserDto = {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  role: string;
  bannedAt: number | null;
  createdAt: number;
};

export async function getUser(id: string): Promise<AdminUserDto> {
  const row = await userRepo.findById(id);
  if (!row) throw new ServiceError(404, "Not found");

  return {
    ...row,
    bannedAt: row.bannedAt ? row.bannedAt.getTime() : null,
    createdAt: row.createdAt.getTime(),
  };
}

export type UpdateUserInput = {
  name?: string;
  email?: string;
  role?: "user" | "admin";
  ban?: boolean;
  unban?: boolean;
};

/**
 * Mirrors the original adapter's short-circuit exactly: if none of
 * name/email/role/ban/unban were provided, nothing is written (not even
 * `updatedAt`) — the update is skipped entirely, not just a no-op SET.
 */
export async function updateUser(
  id: string,
  input: UpdateUserInput,
): Promise<{ ok: true }> {
  const fields: {
    name?: string;
    email?: string;
    role?: "user" | "admin";
    bannedAt?: Date | null;
  } = {};
  if (input.name !== undefined) fields.name = input.name;
  if (input.email !== undefined) fields.email = input.email;
  if (input.role !== undefined) fields.role = input.role;
  if (input.ban) fields.bannedAt = new Date();
  if (input.unban) fields.bannedAt = null;

  if (Object.keys(fields).length === 0) {
    // only updatedAt would have changed — nothing meaningful changed
    return { ok: true };
  }

  await userRepo.updateById(id, { ...fields, updatedAt: new Date() });

  // Banning must cut off access already granted: browser sessions, MCP OAuth
  // consents/refresh tokens and API keys (for good, so an unban does not
  // revive them). Ban lands first so a failure here still
  // leaves the account banned (guards check bannedAt).
  if (input.ban) {
    await sessionRepo.deleteByUserId(id);
    await mcpOauthRepo.revokeAllForUser(id, new Date());
    await mcpApiKeyRepo.revokeAllForUser(id, new Date());
  }
  return { ok: true };
}

export async function deleteUser(
  id: string,
  requestingUserId: string,
): Promise<{ ok: true }> {
  if (id === requestingUserId) {
    throw new ServiceError(400, "Cannot delete yourself");
  }

  // FK cascades from session/account/MCP API keys on delete.
  const rows = await userRepo.deleteById(id);
  if (rows.length === 0) throw new ServiceError(404, "Not found");

  return { ok: true };
}
