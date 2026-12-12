import {
  BACKLINKS_NOT_ACTIVATED_CODE,
  BACKLINKS_NOT_ENABLED_CODE,
  BacklinksGateError,
} from "#server/services/backlinks/errors";
import { ServiceError } from "#server/services/errors";
import {
  COST_ABOVE_MAX_CODE,
  ProviderError,
  type ProviderErrorCode,
} from "#server/services/provider/errors";
import {
  SPEND_LIMIT_REACHED_CODE,
  SpendLimitReachedError,
  type SpendScope,
} from "#server/services/spend/errors";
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

/**
 * Fixed texts for the provider gateway's codes (ADR-010). The code is a public
 * enum, so an agent can act on it; the provider's own message stays in the log.
 */
const PROVIDER_MESSAGES: Record<ProviderErrorCode, string> = {
  provider_not_configured:
    "The data provider is not configured on this instance. Ask the operator to add the provider credentials.",
  provider_out_of_balance:
    "The data provider account has no balance left. Ask the operator to top it up.",
  provider_rate_limited:
    "The data provider is rate limiting requests. Try again in a minute.",
  provider_timeout:
    "The data provider did not answer in time. The request may still have been charged; do not repeat it in a loop.",
  provider_failed:
    "The data provider could not answer this request. Try again later.",
};

/**
 * A spend limit says which one it was, so an agent can tell "wait" from "ask the
 * operator". No amounts: the instance limits are the operator's figures.
 */
const SPEND_LIMIT_MESSAGES: Record<SpendScope, string> = {
  project_month:
    "The monthly spend limit of this project is reached, so nothing was requested. Ask the operator to raise the limit, or wait for the next month (UTC).",
  instance_day:
    "The daily spend limit of the instance is reached, so nothing was requested. It resets at 00:00 UTC.",
  instance_month:
    "The monthly spend limit of the instance is reached, so nothing was requested. Ask the operator to raise the limit, or wait for the next month (UTC).",
};

const COST_ABOVE_MAX_MESSAGE =
  "The estimated maximum cost is above the maxCostUsd you passed, so nothing was requested. Raise maxCostUsd or ask the user to confirm the price.";

const BACKLINKS_MESSAGES: Record<BacklinksGateError["code"], string> = {
  [BACKLINKS_NOT_ENABLED_CODE]:
    "Backlink data is not switched on for this instance. Ask the operator to enable it in the admin settings.",
  [BACKLINKS_NOT_ACTIVATED_CODE]:
    "The data provider account has not activated its backlinks product. Ask the operator to activate it with the provider. The provider did not report a charge for this request.",
};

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

  if (error instanceof ProviderError) {
    return {
      statusCode: error.statusCode,
      message: PROVIDER_MESSAGES[error.code],
    };
  }
  if (error instanceof BacklinksGateError) {
    return {
      statusCode: error.statusCode,
      message: BACKLINKS_MESSAGES[error.code],
    };
  }
  if (
    error instanceof SpendLimitReachedError ||
    error.data?.code === SPEND_LIMIT_REACHED_CODE
  ) {
    const scope = (error.data?.scope ?? "project_month") as SpendScope;
    return {
      statusCode: error.statusCode,
      message:
        SPEND_LIMIT_MESSAGES[scope] ?? SPEND_LIMIT_MESSAGES.project_month,
    };
  }
  if (error.data?.code === COST_ABOVE_MAX_CODE) {
    return { statusCode: error.statusCode, message: COST_ABOVE_MAX_MESSAGE };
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
