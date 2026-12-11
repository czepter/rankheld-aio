/**
 * Wire shapes and fixed values of the user's MCP API keys
 * (`/api/account/mcp/keys`).
 */

/** What every key starts with, so it is recognisable wherever it turns up. */
export const MCP_API_KEY_PREFIX = "rh_";

export const MCP_API_KEY_DEFAULT_EXPIRY_DAYS = 90;
export const MCP_API_KEY_MAX_EXPIRY_DAYS = 365;
export const MCP_API_KEY_MAX_NAME_LENGTH = 100;

export type McpApiKeyProject = { cuid: string; name: string };

export type McpApiKey = {
  id: string;
  name: string;
  scopes: string[];
  /** True: every project of the user, including ones added later. */
  allProjects: boolean;
  /** The selection. Empty with `allProjects`, or once all of it is deleted. */
  projects: McpApiKeyProject[];
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  expired: boolean;
};

export type McpApiKeyCreateRequest = {
  name: string;
  scopes: string[];
  projects: "all" | string[];
  expiresInDays?: number;
};

export type McpApiKeyCreateResponse = {
  /** The secret. This response is the only place it ever appears. */
  key: string;
  apiKey: McpApiKey;
};

export type McpApiKeyListResponse = { keys: McpApiKey[] };

export type McpApiKeyOptionsResponse = {
  /** `paid`: tools behind this scope cause provider costs. */
  scopes: { scope: string; paid: boolean }[];
  projects: (McpApiKeyProject & { rootUrl: string })[];
  defaultExpiryDays: number;
  maxExpiryDays: number;
  maxNameLength: number;
};
