import type { CostEstimate } from "~~/shared/utils/cost-estimate";
import type { ProviderFeatureKey } from "~~/shared/utils/provider-features";

/**
 * The port between the gateway and the spend limits (ADR-010, RANKH-43).
 *
 * The gateway calls `reserve` before every paid request, `settle` in the same
 * transaction that writes the ledger entry, and `release` when the request
 * failed before a billed answer. There is no code path in the gateway that
 * skips these calls; what the guard does with them is the guard's business.
 * This file ships the no-op guard; `server/services/spend/guard.ts` replaces it.
 */
export type SpendClass = "scheduled" | "adhoc";

/** Who spends, on what, and how much at most. */
export type SpendContext = {
  /** The paying project, or null for account-level system work. */
  projectId: number | null;
  /** The signed-in user, or null for system work. */
  userId: string | null;
  /** The `asSystem(...)` reason, or null for a user. */
  actorReason: string | null;
  feature: ProviderFeatureKey;
};

export type SpendReserveOptions = {
  /** The caller's own ceiling. The gateway refuses a call whose worst case is above it. */
  maxCostUsd?: number;
  /** `scheduled` may use the whole limit, `adhoc` stops at the ad-hoc ceiling. */
  class: SpendClass;
};

/** What `reserve` hands back; opaque to the gateway. */
export type SpendReservation = { id: number | null };

export type SpendSettlement = {
  /** What the project is charged. */
  chargedUsd: number;
  /** What the provider billed. */
  actualUsd: number;
};

export interface SpendGuard {
  /**
   * Refuses (throws a `ServiceError`) when the request would pass a limit.
   * Otherwise holds `estimate.maxUsd` against the limits until it is settled,
   * released or expired.
   */
  reserve(
    ctx: SpendContext,
    estimate: CostEstimate,
    options: SpendReserveOptions,
  ): Promise<SpendReservation>;
  /**
   * Turns the reservation into spent money. Called inside the transaction that
   * writes the ledger entry, so spent and reserved never count the same money
   * twice.
   */
  settle(
    reservation: SpendReservation,
    settlement: SpendSettlement,
    ledgerEntryId: number,
  ): Promise<void>;
  /** The request failed before a billed answer: give the reservation back. */
  release(reservation: SpendReservation): Promise<void>;
}

export const noopSpendGuard: SpendGuard = {
  async reserve() {
    return { id: null };
  },
  async settle() {},
  async release() {},
};

let activeGuard: SpendGuard = noopSpendGuard;

export function getSpendGuard(): SpendGuard {
  return activeGuard;
}

/** Installs a guard. Tests use it to inject a fake. */
export function setSpendGuard(guard: SpendGuard | null): void {
  activeGuard = guard ?? noopSpendGuard;
}
