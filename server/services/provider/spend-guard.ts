import type { CostEstimate } from "~~/shared/utils/cost-estimate";
import type { ProviderFeatureKey } from "~~/shared/utils/provider-features";

/**
 * The port between the gateway and the spend limits (ADR-010, RANKH-43).
 *
 * The gateway calls `reserve` before every paid request, `settle` in the same
 * transaction that writes the ledger entry, and `release` when the request
 * failed before a billed answer. There is no code path in the gateway that
 * skips these calls; what the guard does with them is the guard's business.
 * This file ships the no-op guard for tests and the port itself; without a
 * guard installed, `getSpendGuard()` returns the Postgres guard of
 * `server/services/spend/guard.ts`.
 */
export type SpendClass = "scheduled" | "adhoc";

/** Who spends, on what, and how much at most. */
export type SpendContext = {
  /** The paying project, or null for account-level system work. */
  projectId: number | null;
  /**
   * The project's owner when the request started, or null without a project.
   * The account cap and the account's booked spend follow it.
   */
  ownerId: string | null;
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

/**
 * What `reserve` hands back; opaque to the gateway. `id` is null when no limit
 * applied to the request, so nothing was held.
 */
export type SpendReservation = {
  id: number | null;
  /** The paying project, passed back to `afterCommit` for the notification. */
  projectId?: number | null;
};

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
  /**
   * Called after the transaction that settled the reservation has committed.
   * Must not throw: the money is spent whatever this does. The guard uses it
   * to send the 80 % and 100 % mails once the new figures are readable.
   */
  afterCommit?(reservation: SpendReservation): Promise<void>;
}

export const noopSpendGuard: SpendGuard = {
  async reserve() {
    return { id: null };
  },
  async settle() {},
  async release() {},
};

let activeGuard: SpendGuard | null = null;
let defaultGuard: SpendGuard | null = null;

/**
 * The guard the gateway uses. The default (the Postgres guard) is registered by
 * `registerDefaultSpendGuard` when `server/services/spend/guard.ts` loads, so
 * this port stays free of an import of its own implementation.
 */
export function getSpendGuard(): SpendGuard {
  return activeGuard ?? defaultGuard ?? noopSpendGuard;
}

/** Installs a guard. Tests use it to inject a fake; `null` restores the default. */
export function setSpendGuard(guard: SpendGuard | null): void {
  activeGuard = guard;
}

export function registerDefaultSpendGuard(guard: SpendGuard): void {
  defaultGuard = guard;
}
