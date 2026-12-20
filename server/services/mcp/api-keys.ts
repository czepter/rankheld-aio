/**
 * A user's own bearer keys for MCP clients that cannot do OAuth.
 *
 * A key is 256 random bits behind the `rh_` prefix. It is stored as its SHA-256:
 * with that much entropy a slow password hash adds nothing, and the plain hash
 * is what lets one indexed lookup find the key. Next to the hash sit the first
 * four characters after the prefix, so the user can tell keys apart.
 */
import * as mcpApiKeyRepo from "#server/repositories/mcp-api-key.repo";
import * as projectRepo from "#server/repositories/project.repo";
import { ServiceError } from "#server/services/errors";
import { isActiveUser } from "#server/services/mcp/admin-access";
import { requireProjectAccess } from "#server/services/projects/access";
import { createOpaqueToken, hashToken } from "#server/utils/mcp/crypto";
import { MCP_SCOPES, type McpScope } from "#server/utils/mcp/metadata";
import {
  MCP_API_KEY_DEFAULT_EXPIRY_DAYS,
  MCP_API_KEY_HINT_LENGTH,
  MCP_API_KEY_MAX_EXPIRY_DAYS,
  MCP_API_KEY_MAX_NAME_LENGTH,
  MCP_API_KEY_PREFIX,
  type McpApiKey,
  type McpApiKeyCreateRequest,
  type McpApiKeyCreateResponse,
  type McpApiKeyListResponse,
  type McpApiKeyOptionsResponse,
} from "~~/shared/utils/mcp-api-keys";

/**
 * What a key can be given: the user MCP's scopes. Never an operator scope, and
 * not `offline_access`, which only means something to an OAuth client.
 */
export const API_KEY_SCOPES: readonly McpScope[] = MCP_SCOPES.filter(
  (scope) => scope !== "offline_access",
);

/** Scopes whose tools cause provider costs. */
const PAID_SCOPES: ReadonlySet<McpScope> = new Set(["rankheld:keyword:write"]);

const DAY_MS = 24 * 60 * 60 * 1000;
const LAST_USED_RESOLUTION_MS = 60 * 1000;
// 32 bytes in unpadded base64url.
const KEY_FORMAT = new RegExp(`^${MCP_API_KEY_PREFIX}[A-Za-z0-9_-]{43}$`);

function invalid(code: string, message: string): ServiceError {
  return new ServiceError(400, message, { code });
}

type OwnedProject = Awaited<
  ReturnType<typeof projectRepo.listForMember>
>[number];

function toDto(
  row: mcpApiKeyRepo.McpApiKeyRow,
  owned: readonly OwnedProject[],
  now: Date,
): McpApiKey {
  const selected = new Set(row.projectIds ?? []);
  return {
    id: row.cuid,
    name: row.name,
    keyHint: row.keyHint,
    scopes: row.scopes,
    allProjects: row.projectIds === null,
    projects: owned
      .filter((project) => selected.has(project.id))
      .map(({ cuid, name }) => ({ cuid, name })),
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    expired: row.expiresAt <= now,
  };
}

function parseName(value: string): string {
  const name = value.trim();
  if (!name || name.length > MCP_API_KEY_MAX_NAME_LENGTH) {
    throw invalid(
      "invalid_name",
      `Name must have 1 to ${MCP_API_KEY_MAX_NAME_LENGTH} characters`,
    );
  }
  return name;
}

function parseScopeSelection(values: readonly string[]): string[] {
  const scopes = [...new Set(values)];
  const grantable = new Set<string>(API_KEY_SCOPES);
  if (!scopes.length || !scopes.every((scope) => grantable.has(scope))) {
    throw invalid("invalid_scopes", "Choose at least one available scope");
  }
  return scopes;
}

function parseExpiry(value: number | undefined): number {
  const days = value ?? MCP_API_KEY_DEFAULT_EXPIRY_DAYS;
  if (
    !Number.isInteger(days) ||
    days < 1 ||
    days > MCP_API_KEY_MAX_EXPIRY_DAYS
  ) {
    throw invalid(
      "invalid_expiry",
      `Expiry must be 1 to ${MCP_API_KEY_MAX_EXPIRY_DAYS} days`,
    );
  }
  return days;
}

async function resolveProjectSelection(
  userId: string,
  selection: McpApiKeyCreateRequest["projects"],
): Promise<number[] | null> {
  if (selection === "all") return null;
  const cuids = [...new Set(selection)];
  if (!cuids.length) {
    throw invalid("invalid_projects", "Choose at least one project");
  }
  const ids: number[] = [];
  for (const cuid of cuids) {
    ids.push((await requireProjectAccess(userId, cuid, "project.read")).id);
  }
  return ids;
}

export async function createApiKey(
  userId: string,
  input: McpApiKeyCreateRequest,
  now: Date = new Date(),
): Promise<McpApiKeyCreateResponse> {
  if (!(await isActiveUser(userId))) {
    throw new ServiceError(403, "Account is not active");
  }
  const name = parseName(input.name);
  const scopes = parseScopeSelection(input.scopes);
  const days = parseExpiry(input.expiresInDays);
  const projectIds = await resolveProjectSelection(userId, input.projects);

  const key = `${MCP_API_KEY_PREFIX}${createOpaqueToken(32)}`;
  const row = await mcpApiKeyRepo.insert({
    userId,
    name,
    keyHash: hashToken(key),
    keyHint: key.slice(
      MCP_API_KEY_PREFIX.length,
      MCP_API_KEY_PREFIX.length + MCP_API_KEY_HINT_LENGTH,
    ),
    scopes,
    projectIds,
    createdAt: now,
    expiresAt: new Date(now.getTime() + days * DAY_MS),
  });

  const owned = await projectRepo.listForMember(userId);
  return { key, apiKey: toDto(row, owned, now) };
}

/** Every key that was not revoked, newest first. Expired ones are marked. */
export async function listApiKeys(
  userId: string,
  now: Date = new Date(),
): Promise<McpApiKeyListResponse> {
  const [rows, owned] = await Promise.all([
    mcpApiKeyRepo.listUnrevokedByUser(userId),
    projectRepo.listForMember(userId),
  ]);
  return { keys: rows.map((row) => toDto(row, owned, now)) };
}

export async function getApiKeyOptions(
  userId: string,
): Promise<McpApiKeyOptionsResponse> {
  const owned = await projectRepo.listForMember(userId);
  return {
    scopes: API_KEY_SCOPES.map((scope) => ({
      scope,
      paid: PAID_SCOPES.has(scope),
    })),
    projects: owned
      .map(({ cuid, name, rootUrl }) => ({ cuid, name, rootUrl }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    defaultExpiryDays: MCP_API_KEY_DEFAULT_EXPIRY_DAYS,
    maxExpiryDays: MCP_API_KEY_MAX_EXPIRY_DAYS,
    maxNameLength: MCP_API_KEY_MAX_NAME_LENGTH,
  };
}

export async function revokeApiKey(
  userId: string,
  keyCuid: string,
  now: Date = new Date(),
): Promise<void> {
  if (!(await mcpApiKeyRepo.revokeByCuidAndUser(keyCuid, userId, now))) {
    throw new ServiceError(404, "API key not found");
  }
}

/** What a presented key allows right now. */
export type ApiKeyGrant = {
  keyId: string;
  userId: string;
  /** Names the key in the audit log, MCP sessions and confirm tokens. */
  clientId: string;
  scopes: McpScope[];
  /** Null: not limited to a selection. */
  projectCuids: string[] | null;
};

/**
 * Null for anything that is not a usable key, without saying why. Scopes and
 * project ownership are checked again here, not only at creation.
 */
export async function authenticateApiKey(
  presented: string,
  now: Date = new Date(),
): Promise<ApiKeyGrant | null> {
  if (!KEY_FORMAT.test(presented)) return null;
  const row = await mcpApiKeyRepo.findUsableByHash(hashToken(presented), now);
  if (!row) return null;

  let projectCuids: string[] | null = null;
  if (row.projectIds !== null) {
    const selected = new Set(row.projectIds);
    const owned = await projectRepo.listForMember(row.userId);
    projectCuids = owned
      .filter((project) => selected.has(project.id))
      .map((project) => project.cuid);
  }

  await mcpApiKeyRepo.touchLastUsed(
    row.id,
    now,
    new Date(now.getTime() - LAST_USED_RESOLUTION_MS),
  );

  return {
    keyId: row.cuid,
    userId: row.userId,
    clientId: `api-key:${row.cuid}`,
    scopes: API_KEY_SCOPES.filter((scope) => row.scopes.includes(scope)),
    projectCuids,
  };
}
