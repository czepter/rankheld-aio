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

export type LedgerCharge = {
  projectId: number;
  /** The project's owner when the request started. */
  ownerId: string | null;
  chargedUsd: number;
};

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
  charges: LedgerCharge[];
  /**
   * Charges of projects that no longer exist. No charge row and no project sum
   * can be written for them; the owner's account sum still is.
   */
  formerCharges?: { ownerId: string | null; chargedUsd: number }[];
  /** Overrides the scope when it cannot be read off the charges. */
  scope?: "project" | "system";
};

export type LedgerWriteResult =
  { recorded: true; entryId: number; chargedUsd: number } | { recorded: false };

/** The UTC calendar day of a moment, `YYYY-MM-DD`. */
export function utcDay(at: Date): string {
  return at.toISOString().slice(0, 10);
}

/**
 * Collects the daily rollup additions of many entries and writes them once per
 * key: a batch of 100 tasks otherwise does one rollup upsert per task and
 * charge. Pass it to `writeLedgerEntry` and call `flush` inside the same
 * transaction, after the last entry; sums are rounded once at the end.
 */
export type RollupBatch = {
  flush(): Promise<void>;
};

type RollupBatchInternal = RollupBatch & {
  addActual(row: Parameters<typeof providerCostRepo.addActualDaily>[0]): void;
  addCost(row: Parameters<typeof providerCostRepo.addCostDaily>[0]): void;
  addAccount(row: Parameters<typeof providerCostRepo.addAccountDaily>[0]): void;
};

export function createRollupBatch(): RollupBatch {
  const actual = new Map<
    string,
    Parameters<typeof providerCostRepo.addActualDaily>[0]
  >();
  const cost = new Map<
    string,
    Parameters<typeof providerCostRepo.addCostDaily>[0]
  >();
  const account = new Map<
    string,
    Parameters<typeof providerCostRepo.addAccountDaily>[0]
  >();
  const batch: RollupBatchInternal = {
    addActual(row) {
      const key = [row.day, row.scope, row.provider, row.feature].join("|");
      const held = actual.get(key);
      if (held) {
        held.costUsd += row.costUsd;
        held.calls += row.calls;
        held.cachedCalls += row.cachedCalls;
      } else actual.set(key, { ...row });
    },
    addCost(row) {
      const key = [row.day, row.projectId, row.provider, row.feature].join("|");
      const held = cost.get(key);
      if (held) {
        held.chargedUsd += row.chargedUsd;
        held.calls += row.calls;
        held.cachedCalls += row.cachedCalls;
      } else cost.set(key, { ...row });
    },
    addAccount(row) {
      const key = [row.day, row.userId].join("|");
      const held = account.get(key);
      if (held) held.chargedUsd += row.chargedUsd;
      else account.set(key, { ...row });
    },
    async flush() {
      // A fixed order, so two batches never lock the same rows crosswise.
      for (const [, row] of [...actual].sort(([a], [b]) => (a < b ? -1 : 1))) {
        await providerCostRepo.addActualDaily({
          ...row,
          costUsd: roundLedgerUsd(row.costUsd),
        });
      }
      for (const [, row] of [...cost].sort(([a], [b]) => (a < b ? -1 : 1))) {
        await providerCostRepo.addCostDaily({
          ...row,
          chargedUsd: roundLedgerUsd(row.chargedUsd),
        });
      }
      for (const [, row] of [...account].sort(([a], [b]) => (a < b ? -1 : 1))) {
        await providerCostRepo.addAccountDaily({
          ...row,
          chargedUsd: roundLedgerUsd(row.chargedUsd),
        });
      }
      actual.clear();
      cost.clear();
      account.clear();
    },
  };
  return batch;
}

export async function writeLedgerEntry(
  input: LedgerEntryInput,
  now: Date = new Date(),
  rollup?: RollupBatch,
): Promise<LedgerWriteResult> {
  const costUsd = roundLedgerUsd(input.costUsd);
  const charges = input.charges.map((charge) => ({
    projectId: charge.projectId,
    ownerId: charge.ownerId,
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
  const batch = rollup as RollupBatchInternal | undefined;
  const write = {
    actual: batch
      ? (row: Parameters<typeof providerCostRepo.addActualDaily>[0]) =>
          batch.addActual(row)
      : providerCostRepo.addActualDaily,
    cost: batch
      ? (row: Parameters<typeof providerCostRepo.addCostDaily>[0]) =>
          batch.addCost(row)
      : providerCostRepo.addCostDaily,
  };
  await write.actual({
    day,
    scope,
    provider: input.provider,
    feature: input.feature,
    costUsd,
    calls: 1,
    cachedCalls: input.cached ? 1 : 0,
  });
  for (const charge of charges) {
    await write.cost({
      day,
      projectId: charge.projectId,
      provider: input.provider,
      feature: input.feature,
      chargedUsd: charge.chargedUsd,
      calls: 1,
      cachedCalls: input.cached ? 1 : 0,
    });
  }

  const byOwner = new Map<string, number>();
  for (const charge of [...charges, ...(input.formerCharges ?? [])]) {
    if (charge.ownerId === null) continue;
    byOwner.set(
      charge.ownerId,
      (byOwner.get(charge.ownerId) ?? 0) + charge.chargedUsd,
    );
  }
  for (const [userId, sum] of [...byOwner].sort(([a], [b]) =>
    a < b ? -1 : 1,
  )) {
    const chargedUsd = roundLedgerUsd(sum);
    if (chargedUsd === 0) continue;
    const row = { day, userId, chargedUsd };
    if (batch) batch.addAccount(row);
    else await providerCostRepo.addAccountDaily(row);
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
