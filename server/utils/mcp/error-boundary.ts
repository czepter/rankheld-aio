import { ServiceError } from "#server/services/errors";
import { componentLogger } from "#server/infra/logger";
import { SERP_BUDGET_EXCEEDED_CODE } from "~~/shared/utils/account-tracking";

const log = componentLogger("mcp");

/**
 * Client-safe messages for the `ServiceError` status codes services are
 * known to throw. Deliberately a fixed table rather than passing
 * `error.message` through: a service's message is written for server logs /
 * other server-side callers, not vetted for exposure to an MCP client, and
 * the whole point of this boundary is to stop trusting that text.
 *
 * 404 maps to the same "Project not found" text `requireOwnedProject`
 * already uses — this is not a new message, it keeps today's client-visible
 * result byte-identical (see the projects/performance characterization
 * snapshots, which pin this exact string).
 */
const SAFE_SERVICE_ERROR_MESSAGES: Partial<Record<number, string>> = {
  400: "Invalid request.",
  403: "You do not have access to this resource.",
  404: "Project not found",
  409: "The request conflicts with existing state.",
};

/**
 * A refusal by the account's monthly SERP budget says so, so an agent can act
 * on it. Fixed text: no amounts, which are summed over the owner's projects.
 */
const SERP_BUDGET_MESSAGE =
  "Monthly SERP budget exceeded: this change would raise the forecast above the monthly SERP budget of the account, so nothing was saved. Add fewer keywords, use a lower fetch_frequency, or ask the user to raise the budget in the account settings.";

const GENERIC_MESSAGE = "An unexpected error occurred.";

export type SafeMcpError = {
  statusCode: number;
  message: string;
};

/**
 * Translate a thrown `ServiceError` into a status/message pair safe to hand
 * to an MCP client, logging the real detail server-side when the status
 * code isn't one of the known, explicitly-mapped ones.
 *
 * Returns `null` for anything that is not a `ServiceError` — callers keep
 * their own existing handling for those (e.g. the curated, already-safe
 * `McpHttpError`/`OAuthError` shapes from the auth layer), so this never
 * degrades a message that was fine before. Checking `instanceof ServiceError`
 * rather than duck-typing `error.statusCode` is the point: an arbitrary
 * thrown object cannot opt itself out of the safe-message table just by
 * carrying a `statusCode` property.
 */
export function toSafeMcpServiceError(error: unknown): SafeMcpError | null {
  if (!(error instanceof ServiceError)) return null;

  if (error.data?.code === SERP_BUDGET_EXCEEDED_CODE) {
    return { statusCode: error.statusCode, message: SERP_BUDGET_MESSAGE };
  }

  const message = SAFE_SERVICE_ERROR_MESSAGES[error.statusCode];
  if (message !== undefined) {
    return { statusCode: error.statusCode, message };
  }

  log.error(
    { err: error, statusCode: error.statusCode },
    "ServiceError with an unmapped status; degrading to a generic client message",
  );
  return { statusCode: 500, message: GENERIC_MESSAGE };
}
