import { ServiceError } from "#server/services/errors";

/**
 * Errors of the spend guard (RANKH-43). `code` is a public enum:
 * `handleServiceError` forwards `data` for a 4xx, and the MCP error boundary
 * turns it into a fixed message. `cost_above_max` lives with the gateway
 * (`server/services/provider/errors.ts`), because the gateway checks it before
 * it reaches the guard.
 */

export const SPEND_LIMIT_REACHED_CODE = "spend_limit_reached";

export const SPEND_SCOPES = [
  "project_month",
  "instance_day",
  "instance_month",
] as const;
export type SpendScope = (typeof SPEND_SCOPES)[number];

const SCOPE_TEXT: Record<SpendScope, string> = {
  project_month: "monthly limit of this project",
  instance_day: "daily limit of the instance",
  instance_month: "monthly limit of the instance",
};

export class SpendLimitReachedError extends ServiceError {
  readonly code = SPEND_LIMIT_REACHED_CODE;

  constructor(
    readonly scope: SpendScope,
    /** The limit that applied, after the ad-hoc ceiling when it was an ad-hoc request. */
    readonly limitUsd: number,
    readonly committedUsd: number,
    readonly requestedUsd: number,
    readonly requestClass: "scheduled" | "adhoc",
  ) {
    super(
      402,
      `Spend limit reached: the ${SCOPE_TEXT[scope]} is ${limitUsd} USD, ${committedUsd} USD are used or reserved and this request needs up to ${requestedUsd} USD`,
      {
        code: SPEND_LIMIT_REACHED_CODE,
        scope,
        limitUsd,
        committedUsd,
        requestedUsd,
      },
    );
    this.name = "SpendLimitReachedError";
  }
}

export function isSpendLimitReachedError(
  error: unknown,
): error is SpendLimitReachedError {
  return error instanceof SpendLimitReachedError;
}
