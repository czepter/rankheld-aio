import {
  MCP_API_KEY_PREFIX,
  type McpApiKey,
  type McpApiKeyOptionsResponse,
} from "~~/shared/utils/mcp-api-keys";

/** From this many days left on, the list warns about the expiry. */
export const API_KEY_EXPIRY_WARNING_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_SCOPES = ["rankheld:project:read", "rankheld:analysis:read"];
const VALIDITY_DAYS = [7, 30, 90, 180, 365];

export const apiKeyHintLabel = (hint: string) =>
  `${MCP_API_KEY_PREFIX}${hint}…`;

export type ApiKeyExpiry =
  { state: "expired" } | { state: "soon"; days: number } | { state: "ok" };

export function apiKeyExpiry(
  key: Pick<McpApiKey, "expired" | "expiresAt">,
  now: Date,
): ApiKeyExpiry {
  const left = new Date(key.expiresAt).getTime() - now.getTime();
  if (key.expired || left <= 0) return { state: "expired" };
  const days = Math.ceil(left / DAY_MS);
  return days <= API_KEY_EXPIRY_WARNING_DAYS
    ? { state: "soon", days }
    : { state: "ok" };
}

/** The read scopes. A paid scope is only ever chosen by hand. */
export const defaultApiKeyScopes = (
  scopes: McpApiKeyOptionsResponse["scopes"],
) =>
  scopes
    .filter(({ scope, paid }) => !paid && DEFAULT_SCOPES.includes(scope))
    .map(({ scope }) => scope);

export const apiKeyValidityChoices = (
  defaultDays: number,
  maxDays: number,
): number[] =>
  [...new Set([...VALIDITY_DAYS, defaultDays, maxDays])]
    .filter((days) => days <= maxDays)
    .sort((a, b) => a - b);
