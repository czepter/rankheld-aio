import * as providerCostRepo from "#server/repositories/provider-cost.repo";
import { roundLedgerUsd } from "~~/shared/utils/cost-estimate";

import type { ProviderName } from "~~/shared/utils/provider-features";

/**
 * The one writer of the cost ledger (ADR-010).
 *
 * The ledger keeps two amounts. The actual provider cost is what the instance
 * pays, once per billed call or task (`provider_cost_entries`). The charged
 * amount is what a project is charged, once per project and task
 * (`provider_charges`). Every write here also updates both daily rollups in the
 * same database transaction, because every sum (admin views, spend limits)
 * reads the rollups, never the ledger.
 *
 * Callers wrap their writes in `inTransaction` when other rows (the cache row,
 * the reservation) must commit with the entry; the repositories join whatever
 * transaction is open.
 */

/**
 * Appended to the endpoint of an entry that records money the provider MAY have
 * billed (a timeout, a connection that broke after sending). Its cost is the
 * estimate, not a reported amount. Limits count it like any other cost.
 */
export const UNCONFIRMED_ENDPOINT_SUFFIX = "#unconfirmed";

export type LedgerEntryInput = {
  provider: ProviderName;
  feature: string;
  endpoint: string;
  units: number;
  /** Exactly what the provider reported. Zero for a cache hit. */
  costUsd: number;
  cached: boolean;
  /** The provider's id of the task. Makes a repeated write a no-op. */
  externalTaskId: string | null;
  userId: string | null;
  actorReason: string | null;
  /** Projects charged for this entry, with the amount each one is charged. */
  charges: { projectId: number; chargedUsd: number }[];
  /** Overrides the scope when it cannot be read off the charges. */
  scope?: "project" | "system";
};

export type LedgerWriteResult =
  { recorded: true; entryId: number; chargedUsd: number } | { recorded: false };

/** The UTC calendar day of a moment, `YYYY-MM-DD`. */
export function utcDay(at: Date): string {
  return at.toISOString().slice(0, 10);
}

export async function writeLedgerEntry(
  input: LedgerEntryInput,
  now: Date = new Date(),
): Promise<LedgerWriteResult> {
  const costUsd = roundLedgerUsd(input.costUsd);
  const charges = input.charges.map((charge) => ({
    projectId: charge.projectId,
    chargedUsd: roundLedgerUsd(charge.chargedUsd),
  }));
  const scope = input.scope ?? (charges.length > 0 ? "project" : "system");

  const entryId = await providerCostRepo.insertEntry({
    scope,
    userId: input.userId,
    actorReason: input.actorReason,
    provider: input.provider,
    feature: input.feature,
    endpoint: input.endpoint,
    units: input.units,
    costUsd,
    cached: input.cached,
    externalTaskId: input.externalTaskId,
    createdAt: now,
  });
  // The same provider task twice: nothing else is written for it.
  if (entryId === null) return { recorded: false };

  await providerCostRepo.insertCharges(
    charges.map((charge) => ({
      entryId,
      projectId: charge.projectId,
      feature: input.feature,
      chargedUsd: charge.chargedUsd,
    })),
  );

  const day = utcDay(now);
  await providerCostRepo.addActualDaily({
    day,
    scope,
    provider: input.provider,
    feature: input.feature,
    costUsd,
    calls: 1,
    cachedCalls: input.cached ? 1 : 0,
  });
  for (const charge of charges) {
    await providerCostRepo.addCostDaily({
      day,
      projectId: charge.projectId,
      provider: input.provider,
      feature: input.feature,
      chargedUsd: charge.chargedUsd,
      calls: 1,
      cachedCalls: input.cached ? 1 : 0,
    });
  }

  return {
    recorded: true,
    entryId,
    chargedUsd: roundLedgerUsd(
      charges.reduce((sum, charge) => sum + charge.chargedUsd, 0),
    ),
  };
}

/**
 * Corrects the actual cost of an already recorded entry by `deltaUsd`. Charges
 * are never adjusted: they come from the price table, not from the reported
 * cost. Counts as no call.
 */
export async function writeLedgerAdjustment(
  parent: {
    id: number;
    scope: "project" | "system";
    provider: ProviderName;
    feature: string;
    endpoint: string;
  },
  deltaUsd: number,
  now: Date = new Date(),
): Promise<number | null> {
  const delta = roundLedgerUsd(deltaUsd);
  if (delta === 0) return null;
  const entryId = await providerCostRepo.insertEntry({
    scope: parent.scope,
    userId: null,
    actorReason: "cost-adjustment",
    provider: parent.provider,
    feature: parent.feature,
    endpoint: parent.endpoint,
    units: 0,
    costUsd: delta,
    cached: false,
    externalTaskId: null,
    adjustsEntryId: parent.id,
    createdAt: now,
  });
  if (entryId === null) return null;
  await providerCostRepo.addActualDaily({
    day: utcDay(now),
    scope: parent.scope,
    provider: parent.provider,
    feature: parent.feature,
    costUsd: delta,
    calls: 0,
    cachedCalls: 0,
  });
  return entryId;
}
