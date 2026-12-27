import type { H3Event } from "h3";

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
import { PLANNED_RANKINGS_OVER_LIMIT_CODE } from "~~/shared/utils/account-spend";
import { MEASUREMENT_QUOTA_EXCEEDED_CODE } from "~~/shared/utils/measurement-quota";
import { componentLogger } from "#server/infra/logger";
import {
  TARGET_PAGE_REFUSED_CODE,
  type TargetPageRefusal,
} from "#server/services/performance/keyword-target-change";

const log = componentLogger("mcp");

/**
 * Client-safe messages for the `ServiceError` status codes services are
 * known to throw. Deliberately a fixed table rather than passing
 * `error.message` through: a service's message is written for server logs /
 * other server-side callers, not vetted for exposure to an MCP client, and
 * the whole point of this boundary is to stop trusting that text.
 *
 * 404 maps to the same "Project not found" text `requireProjectAccess`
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
  // The full text depends on the date; see accountSpendMessage.
  account_month:
    "The monthly spend limit of the project owner's account does not allow this request, so nothing was requested. Planned rankings go on.",
  instance_day:
    "The daily spend limit of the instance is reached, so nothing was requested. It resets at 00:00 UTC.",
  instance_month:
    "The monthly spend limit of the instance is reached, so nothing was requested. Ask the operator to raise the limit, or wait for the next month (UTC).",
};

/** The account cap, without its amounts: they are the owner's. */
function accountSpendMessage(resumesOn: string | null): string {
  const next = resumesOn
    ? `It is free again on ${resumesOn} 00:00 UTC.`
    : "Waiting does not free it: pause keywords or choose a slower cadence.";
  return `${SPEND_LIMIT_MESSAGES.account_month} ${next}`;
}

const PLANNED_RANKINGS_MESSAGE =
  "The planned rankings would exceed the monthly spend limit of the project owner's account, so nothing was changed. Use fewer keywords or a slower cadence.";

/** The account's own figures, and only offered to roles that can spend. */
function measurementQuotaMessage(facts: {
  used: number;
  requested: number;
  limit: number;
  free: number;
}): string {
  return `The weekly measurement quota of the project owner is not enough, so nothing was changed. In use: ${facts.used} of ${facts.limit} measurements per week, requested: ${facts.requested}, free: ${facts.free}. A keyword costs 7 per week daily and 1 weekly or monthly. Request fewer, pause keywords or choose a slower cadence.`;
}

const COST_ABOVE_MAX_MESSAGE =
  "The estimated maximum cost is above the maxCostUsd you passed, so nothing was requested. Raise maxCostUsd or ask the user to confirm the price.";

const BACKLINKS_MESSAGES: Record<BacklinksGateError["code"], string> = {
  [BACKLINKS_NOT_ENABLED_CODE]:
    "Backlink data is not switched on for this instance. Ask the operator to enable it in the admin settings.",
  [BACKLINKS_NOT_ACTIVATED_CODE]:
    "The data provider account has not activated its backlinks product. Ask the operator to activate it with the provider. The provider did not report a charge for this request.",
};

type RefusalFacts = { value: string; status: number };

/** Why a target page was not set. `value` is text the caller sent itself. */
const TARGET_PAGE_MESSAGES: Record<
  TargetPageRefusal,
  (facts: RefusalFacts) => string
> = {
  keyword_input: () =>
    "Pass either keyword_query / keyword_query_cuid (a Search Console query) or tracked_keyword_cuid (a tracked SERP keyword).",
  page_input: () => "Pass exactly one of target_page_url or target_page_cuid.",
  unknown_query: () => "Keyword query not found in this project.",
  unknown_tracked_keyword: () => "Tracked keyword not found in this project.",
  synthetic_query: () =>
    "The collected unassigned queries cannot have a target page.",
  unknown_page: () =>
    "Target page not found in this project. Name it by its address with target_page_url.",
  address_as_cuid: ({ value }) =>
    `"${value}" is an address, not a page cuid. Pass it as target_page_url.`,
  invalid_url: ({ value }) => `"${value}" is not an http or https address.`,
  foreign_domain: ({ value }) =>
    `"${value}" is not a known page and not on the domain of this project.`,
  redirect: ({ value, status }) =>
    `"${value}" redirects (status ${status}), so it was not added. Pass the address it redirects to.`,
  error_status: ({ value, status }) =>
    `"${value}" answered with status ${status}, so it was not added.`,
  unreachable: ({ value }) =>
    `"${value}" could not be reached, so it was not added.`,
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
        scope === "account_month"
          ? accountSpendMessage(
              (error.data?.resumesOn ?? null) as string | null,
            )
          : (SPEND_LIMIT_MESSAGES[scope] ?? SPEND_LIMIT_MESSAGES.project_month),
    };
  }
  if (error.data?.code === PLANNED_RANKINGS_OVER_LIMIT_CODE) {
    return {
      statusCode: error.statusCode,
      message: PLANNED_RANKINGS_MESSAGE,
    };
  }
  if (error.data?.code === MEASUREMENT_QUOTA_EXCEEDED_CODE) {
    return {
      statusCode: error.statusCode,
      message: measurementQuotaMessage(
        error.data as Parameters<typeof measurementQuotaMessage>[0],
      ),
    };
  }
  if (error.data?.code === COST_ABOVE_MAX_CODE) {
    return { statusCode: error.statusCode, message: COST_ABOVE_MAX_MESSAGE };
  }

  if (error.data?.code === TARGET_PAGE_REFUSED_CODE) {
    const { reason, value, status } = error.data as RefusalFacts & {
      reason: TargetPageRefusal;
    };
    return {
      statusCode: error.statusCode,
      message: TARGET_PAGE_MESSAGES[reason]({ value, status }),
    };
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

/**
 * Shared HTTP error handler for `/api/mcp` GET, POST, and DELETE endpoints.
 *
 * - `ServiceError` instances are mapped through `toSafeMcpServiceError` so
 *   server-internal messages never leak.
 * - Intentional 4xx errors (e.g. `McpHttpError` 401 with `WWW-Authenticate`,
 *   or h3 4xx errors) pass through with their status code, headers, and
 *   message intact.
 * - Any unexpected error (including 5xx errors and infrastructure errors like
 *   Redis/Postgres failures carrying hosts or ports) is logged server-side and
 *   converted to a fixed generic 500 response.
 */
export function handleMcpRouteError(event: H3Event, error: unknown): never {
  const safe = toSafeMcpServiceError(error);
  if (safe) {
    throw createError({ statusCode: safe.statusCode, message: safe.message });
  }

  const typed = error as Partial<{
    statusCode: number;
    message: string;
    headers: Record<string, string>;
  }> | null;
  const statusCode =
    typeof typed?.statusCode === "number" ? typed.statusCode : undefined;

  if (statusCode !== undefined && statusCode >= 400 && statusCode < 500) {
    for (const [key, value] of Object.entries(typed?.headers ?? {})) {
      setHeader(event, key, value);
    }
    throw createError({
      statusCode,
      message: typed?.message ?? "Invalid request.",
    });
  }

  log.error(
    { err: error, statusCode },
    "Unexpected error handling MCP HTTP request",
  );
  throw createError({
    statusCode: 500,
    message: GENERIC_MESSAGE,
  });
}
