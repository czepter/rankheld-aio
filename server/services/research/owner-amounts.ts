import type { Actor } from "#server/services/context";
import { isSystemContext } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import {
  COST_ABOVE_MAX_CODE,
  CostAboveMaxError,
} from "#server/services/provider/errors";
import {
  SPEND_LIMIT_REACHED_CODE,
  SpendLimitReachedError,
} from "#server/services/spend/errors";
import { loadSpendSettings } from "#server/services/spend/limits";
import { roundLedgerUsd } from "~~/shared/utils/cost-estimate";

/**
 * What an owner may see of money (RANKH-43, decision 8).
 *
 * An owner sees what the project was charged and nothing of the instance's own
 * figures, and none at all while `spend.ownersSeeAmounts` is off. For live
 * research the project is charged the full price of every task it starts, which
 * is what the provider billed, so the charged amount of a run is the sum of
 * what its calls cost, failed and unconfirmed calls included (`chargedUsd`).
 *
 * System actors (an agent acting for the instance) see amounts.
 */
export async function ownerAmountsVisible(actor: Actor): Promise<boolean> {
  if (isSystemContext(actor)) return true;
  return (await loadSpendSettings()).ownersSeeAmounts;
}

/** An amount as the owner may see it: the number, or null when amounts are hidden. */
export function shownAmount(value: number, visible: boolean): number | null {
  return visible ? roundLedgerUsd(value) : null;
}

/** What a call of a run was charged: its cost, rounded like the ledger. */
export function chargedUsd(costUsd: number): number {
  return roundLedgerUsd(costUsd);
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
    });
  }
  if (error instanceof CostAboveMaxError && !amountsVisible) {
    return new ServiceError(
      422,
      "The estimated cost is above the maximum you allowed",
      { code: COST_ABOVE_MAX_CODE },
    );
  }
  return error;
}
