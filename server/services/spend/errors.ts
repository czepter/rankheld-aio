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
  "account_month",
  "instance_day",
  "instance_month",
] as const;
export type SpendScope = (typeof SPEND_SCOPES)[number];

const SCOPE_TEXT: Record<SpendScope, string> = {
  project_month: "monthly limit of this project",
  account_month: "monthly limit of the project owner's account",
  instance_day: "daily limit of the instance",
  instance_month: "monthly limit of the instance",
};

/**
 * Who may read the amounts in the message and in `data`.
 *
 * - `none`: nobody (the default). Says which limit held and nothing else.
 * - `project`: the project's own figures (its monthly limit and what counts
 *   against it); only for the `project_month` scope, only when
 *   `spend.ownersSeeAmounts` is on.
 * - `all`: every figure.
 *
 * The account's figures are the owner's and the admin's; a member of a project
 * never reads them, so they are only shown with `all`.
 *
 * Instance limits and the instance's usage are admin information: an owner
 * never reads them, whatever the setting says. The figures stay on the error
 * object for the server's own use (logs, the admin views).
 */
export type SpendAmountVisibility = "none" | "project" | "all";

export class SpendLimitReachedError extends ServiceError {
  readonly code = SPEND_LIMIT_REACHED_CODE;

  constructor(
    readonly scope: SpendScope,
    /** The limit that applied, after the ad-hoc ceiling when it was an ad-hoc request. */
    readonly limitUsd: number,
    readonly committedUsd: number,
    readonly requestedUsd: number,
    readonly requestClass: "scheduled" | "adhoc",
    readonly visibility: SpendAmountVisibility = "none",
    /**
     * `account_month` only: the first day of the next UTC month, or null when
     * waiting does not help. A date, no amount, so everyone may read it.
     */
    readonly resumesOn: string | null = null,
  ) {
    const extra = scope === "account_month" ? { resumesOn } : {};
    const showAmounts =
      visibility === "all" ||
      (visibility === "project" && scope === "project_month");
    super(
      402,
      showAmounts
        ? `Spend limit reached: the ${SCOPE_TEXT[scope]} is ${limitUsd} USD, ${committedUsd} USD are used or reserved and this request needs up to ${requestedUsd} USD`
        : `Spend limit reached: the ${SCOPE_TEXT[scope]} is reached`,
      showAmounts
        ? {
            code: SPEND_LIMIT_REACHED_CODE,
            scope,
            limitUsd,
            committedUsd,
            requestedUsd,
            ...extra,
          }
        : { code: SPEND_LIMIT_REACHED_CODE, scope, ...extra },
    );
    this.name = "SpendLimitReachedError";
  }

  /** The same refusal, with the amounts the reader may see. */
  withVisibility(visibility: SpendAmountVisibility): SpendLimitReachedError {
    return new SpendLimitReachedError(
      this.scope,
      this.limitUsd,
      this.committedUsd,
      this.requestedUsd,
      this.requestClass,
      visibility,
      this.resumesOn,
    );
  }
}

export function isSpendLimitReachedError(
  error: unknown,
): error is SpendLimitReachedError {
  return error instanceof SpendLimitReachedError;
}
