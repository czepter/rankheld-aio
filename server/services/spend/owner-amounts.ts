import type { Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import {
  COST_ABOVE_MAX_CODE,
  CostAboveMaxError,
} from "#server/services/provider/errors";
import {
  SPEND_LIMIT_REACHED_CODE,
  SpendLimitReachedError,
} from "#server/services/spend/errors";
import { amountsVisibleTo } from "#server/services/spend/amounts-visible";
import {
  roundLedgerUsd,
  type ShownAmounts,
} from "~~/shared/utils/cost-estimate";

/**
 * What an owner may see of money (RANKH-43, decision 8). One rule for every
 * paid route and tool: owners see estimates and what the project was charged;
 * with `spend.ownersSeeAmounts` off they see neither. Units and assumptions of
 * an estimate stay, amounts become null. Services compute with the real
 * figures and apply this to what they answer with, never to what they check.
 *
 * For live research the project is charged the full price of every task it
 * starts, which is what the provider billed, so the charged amount of a run is
 * the sum of what its calls cost, failed and unconfirmed calls included
 * (`chargedUsd`). Instance figures never reach an owner (`spend/errors.ts`).
 *
 * System actors (an agent acting for the instance) and instance admins see
 * amounts.
 */
export async function ownerAmountsVisible(actor: Actor): Promise<boolean> {
  return amountsVisibleTo(actor);
}

/** An amount as the owner may see it: the number, or null when amounts are hidden. */
export function shownAmount(value: number, visible: boolean): number | null {
  return visible ? roundLedgerUsd(value) : null;
}

/** What a call of a run was charged: its cost, rounded like the ledger. */
export function chargedUsd(costUsd: number): number {
  return roundLedgerUsd(costUsd);
}

/** An estimate as the owner may see it. */
export function hideEstimate<T extends { expectedUsd: number; maxUsd: number }>(
  estimate: T,
  visible: boolean,
): ShownAmounts<T> {
  return {
    ...estimate,
    expectedUsd: visible ? estimate.expectedUsd : null,
    maxUsd: visible ? estimate.maxUsd : null,
    amountsVisible: visible,
  };
}

export async function shownEstimate<
  T extends { expectedUsd: number; maxUsd: number },
>(actor: Actor, estimate: T): Promise<ShownAmounts<T>> {
  return hideEstimate(estimate, await amountsVisibleTo(actor));
}

/**
 * Turns an error of a paid call into what an owner may be told.
 *
 * - `spend_limit_reached` carries the instance's limit, what is committed and
 *   what was requested in its `data`; none of that goes out. The owner learns
 *   that a limit was reached and which one (a state and a scope), nothing else.
 * - `cost_above_max` names the estimate's worst case: only while amounts are
 *   visible.
 * - Everything else passes as it is (provider errors carry a public code).
 */
export function forOwner(error: unknown, amountsVisible: boolean): unknown {
  if (error instanceof SpendLimitReachedError) {
    return new ServiceError(402, "A spend limit has been reached", {
      code: SPEND_LIMIT_REACHED_CODE,
      scope: error.scope,
      ...(error.scope === "account_month"
        ? { resumesOn: error.resumesOn }
        : {}),
    });
  }
  if (error instanceof CostAboveMaxError && !amountsVisible) {
    return new ServiceError(422, COST_ABOVE_MAX_HIDDEN, {
      code: COST_ABOVE_MAX_CODE,
    });
  }
  return error;
}

export const COST_ABOVE_MAX_HIDDEN =
  "The estimated cost is above the maximum you allowed";

/**
 * Runs a paid action and takes the amounts out of a `cost_above_max` refusal
 * when the caller may not see them. A spend limit refusal needs no help
 * here: the guard already words it for its reader.
 */
export async function hidingAmounts<T>(
  actor: Actor,
  work: () => Promise<T>,
): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof CostAboveMaxError)) throw error;
    throw forOwner(error, await amountsVisibleTo(actor));
  }
}

/** 400 `confirm_required`, with the price only for a caller who may see it. */
export function confirmRequired(
  message: string,
  estimate: { expectedUsd: number; maxUsd: number },
  visible: boolean,
): ServiceError {
  return new ServiceError(400, message, {
    code: "confirm_required",
    ...(visible
      ? { expectedUsd: estimate.expectedUsd, maxUsd: estimate.maxUsd }
      : {}),
  });
}

/**
 * The ceiling a caller agreed to, where one is required. A caller who sees
 * amounts names it (`maxCostUsd`). One who does not says `confirmed: true`,
 * and the server's own estimate is the ceiling. Undefined: not confirmed.
 *
 * A caller who may not see amounts never sets the ceiling: a `maxCostUsd` of
 * theirs only counts as confirmation. Held against the price, it would tell
 * them the price through free 422 refusals.
 */
export function confirmedCeiling(
  input: { maxCostUsd?: number; confirmed?: boolean },
  estimate: { maxUsd: number },
  visible: boolean,
): number | undefined {
  if (visible) return input.maxCostUsd;
  return input.maxCostUsd !== undefined || input.confirmed === true
    ? estimate.maxUsd
    : undefined;
}

/** What a caller agreed to, as a paid service takes it. */
export type CostCeiling = { maxCostUsd?: number; confirmed?: boolean };

/**
 * The ceiling of a run where no confirmation is demanded: the amount a caller
 * who sees amounts names; for a `maxCostUsd` or `confirmed` from one who does
 * not, the server's own estimate (the rule of `confirmedCeiling`); otherwise
 * none. The estimate is only computed when it is needed.
 */
export async function agreedCeiling(
  actor: Actor,
  input: CostCeiling,
  estimate: () => Promise<{ maxUsd: number }> | { maxUsd: number },
): Promise<number | undefined> {
  if (input.maxCostUsd === undefined && input.confirmed !== true) {
    return undefined;
  }
  if (await amountsVisibleTo(actor)) return input.maxCostUsd;
  return confirmedCeiling(input, await estimate(), false);
}
