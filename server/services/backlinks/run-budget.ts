import { CostAboveMaxError } from "#server/services/provider/errors";
import { roundLedgerUsd } from "~~/shared/utils/cost-estimate";

/**
 * The ceiling a caller set with `maxCostUsd`, as one running budget over all
 * the paid calls of an action (RANKH-54). Each call gets what is left of it,
 * and everything charged counts, a billed failure included, so the sum of the
 * calls can never pass the amount the caller agreed to.
 */
export class RunBudget {
  private spentUsd = 0;

  constructor(private readonly maxUsd: number | undefined) {}

  /** What the next call may cost at most; undefined when the caller set no ceiling. */
  remaining(): number | undefined {
    if (this.maxUsd === undefined) return undefined;
    return Math.max(0, roundLedgerUsd(this.maxUsd - this.spentUsd));
  }

  /** Books what a call was charged (an answer or a billed failure). */
  add(usd: number): void {
    this.spentUsd = roundLedgerUsd(this.spentUsd + usd);
  }

  get total(): number {
    return this.spentUsd;
  }

  /**
   * Refuses the whole action before its first call when the worst cases of all
   * its calls together are above the ceiling.
   */
  assertCovers(worstCaseUsd: number): void {
    if (this.maxUsd !== undefined && worstCaseUsd > this.maxUsd + 1e-9) {
      throw new CostAboveMaxError(worstCaseUsd, this.maxUsd);
    }
  }
}
