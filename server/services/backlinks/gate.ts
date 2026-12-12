import { getInstanceSetting } from "#server/services/settings/instance-settings";
import { isSystemContext, type Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import {
  CostAboveMaxError,
  ProviderError,
} from "#server/services/provider/errors";
import {
  SPEND_LIMIT_REACHED_CODE,
  isSpendLimitReachedError,
} from "#server/services/spend/errors";

import { BACKLINKS_NOT_ACTIVATED_STATUS } from "#server/services/provider/calls/backlinks-price";

import {
  BACKLINKS_NOT_ACTIVATED_CODE,
  BACKLINKS_NOT_ENABLED_CODE,
  BacklinksGateError,
} from "./errors";

/**
 * Switch and failure translation shared by every backlink service (RANKH-54,
 * RANKH-55).
 */

/** 503 `backlinks_not_enabled` while the operator has not switched backlinks on. Nothing is asked of the provider. */
export async function assertBacklinksEnabled(): Promise<void> {
  if (!(await getInstanceSetting("backlinks.enabled"))) {
    throw new BacklinksGateError(
      BACKLINKS_NOT_ENABLED_CODE,
      "Backlink data is not enabled on this instance",
    );
  }
}

export async function isBacklinksEnabled(): Promise<boolean> {
  return getInstanceSetting("backlinks.enabled");
}

/**
 * What a failed call becomes for a caller. The provider's 40204 (backlinks
 * product not activated on the account) is its own state, not a failure to
 * retry. A spend limit loses its amounts: `SpendLimitReachedError.data` holds
 * the limit and the committed sum, which owners must not see (the instance
 * limits are the operator's figures, and owners see amounts only when
 * `spend.ownersSeeAmounts` allows it), so only the scope survives.
 */
export function translateBacklinkFailure(error: unknown): unknown {
  if (
    error instanceof ProviderError &&
    error.providerStatusCode === BACKLINKS_NOT_ACTIVATED_STATUS
  ) {
    return new BacklinksGateError(
      BACKLINKS_NOT_ACTIVATED_CODE,
      "The provider account has not activated the backlinks product",
    );
  }
  if (isSpendLimitReachedError(error)) {
    return new ServiceError(402, "Spend limit reached", {
      code: SPEND_LIMIT_REACHED_CODE,
      scope: error.scope,
    });
  }
  return error;
}

/** The public code of a failure, for a list of missing parts and a run record. */
export function failureCode(error: unknown): string {
  if (error instanceof BacklinksGateError) return error.code;
  if (error instanceof ProviderError) return error.code;
  if (error instanceof CostAboveMaxError) return error.code;
  if (error instanceof ServiceError) {
    const code = error.data?.code;
    if (typeof code === "string") return code;
    return `http_${error.statusCode}`;
  }
  return "failed";
}

/**
 * A failure that says every further paid call of this run would fail too (the
 * account, the limits, a timeout): the run stops instead of paying for the
 * next part.
 */
export function stopsTheRun(error: unknown): boolean {
  if (error instanceof BacklinksGateError) return true;
  if (error instanceof CostAboveMaxError) return true;
  if (error instanceof ProviderError) {
    return error.code !== "provider_failed" || error.possiblyBilled;
  }
  return (
    error instanceof ServiceError &&
    error.data?.code === SPEND_LIMIT_REACHED_CODE
  );
}

/** What a failed provider call was charged: a billed failure counts, anything else is 0. */
export function billedUsdOf(error: unknown): number {
  return error instanceof ProviderError ? (error.billedUsd ?? 0) : 0;
}

/**
 * Whether the caller may see amounts. Owners (user actors) see what they were
 * charged only while `spend.ownersSeeAmounts` is on; a system actor always.
 */
export async function amountsVisibleTo(actor: Actor): Promise<boolean> {
  if (isSystemContext(actor)) return true;
  return getInstanceSetting("spend.ownersSeeAmounts");
}
