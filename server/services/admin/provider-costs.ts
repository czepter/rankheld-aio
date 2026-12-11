import * as projectRepo from "#server/repositories/project.repo";
import * as providerCostRepo from "#server/repositories/provider-cost.repo";
import {
  loadSpendSettings,
  resolveProjectLimits,
  spendPeriods,
  type ProjectLimit,
} from "#server/services/spend/limits";
import { roundLedgerUsd } from "~~/shared/utils/cost-estimate";

/**
 * Cost views for the admin console (ADR-010). Every number comes from the two
 * daily rollups, never from the ledger: `provider_actual_daily` (what the
 * instance pays the provider) and `provider_cost_daily` (what projects were
 * charged). The difference is margin: shared tasks are charged in full to every
 * tracking project, so the charges add up to more than the actual cost.
 */

export const PROVIDER_COST_PERIODS = ["today", "month", "90d"] as const;
export type ProviderCostPeriod = (typeof PROVIDER_COST_PERIODS)[number];

export function isProviderCostPeriod(
  value: unknown,
): value is ProviderCostPeriod {
  return (PROVIDER_COST_PERIODS as readonly unknown[]).includes(value);
}

export type ProviderCostFeatureRow = {
  feature: string;
  actualUsd: number;
  chargedUsd: number;
  marginUsd: number;
  calls: number;
  cachedCalls: number;
};

export type ProviderCostProjectRow = {
  /** Null for the aggregated row of deleted projects. */
  projectCuid: string | null;
  name: string | null;
  deleted: boolean;
  chargedUsd: number;
  /** The project's own limit or the instance default (RANKH-43); null for deleted projects. */
  limit: ProjectLimit | null;
  /** What the project was charged this UTC month, whatever the report's period is. */
  monthChargedUsd: number | null;
  byFeature: {
    feature: string;
    chargedUsd: number;
    calls: number;
    cachedCalls: number;
  }[];
};

export type ProviderCostsReport = {
  period: ProviderCostPeriod;
  /** First UTC day of the period, `YYYY-MM-DD`. */
  since: string;
  /** First UTC day the ledger has data for, or null. There is no backfill. */
  recordedSince: string | null;
  /** What the instance paid the provider. */
  actualUsd: number;
  /** The sum of all charges. */
  chargedUsd: number;
  /** Charged minus the actual cost of entries that belong to a project. */
  marginUsd: number;
  /** Actual cost of entries that belong to no project ("Nicht zugeordnet"). */
  unassignedUsd: number;
  byFeature: ProviderCostFeatureRow[];
  /** A project row has no actual cost: shared tasks belong to no single project. */
  projects: ProviderCostProjectRow[];
};

function utcDay(at: Date): string {
  return at.toISOString().slice(0, 10);
}

/** First and last UTC day of a period, both inclusive. */
export function periodRange(
  period: ProviderCostPeriod,
  now: Date,
): { since: string; until: string } {
  const until = utcDay(now);
  if (period === "today") return { since: until, until };
  if (period === "month") return { since: `${until.slice(0, 8)}01`, until };
  const start = new Date(now);
  start.setUTCDate(start.getUTCDate() - 89);
  return { since: utcDay(start), until };
}

export async function getProviderCosts(
  period: ProviderCostPeriod,
  now: Date = new Date(),
): Promise<ProviderCostsReport> {
  const { since, until } = periodRange(period, now);
  const [actualRows, chargedRows, recordedSince] = await Promise.all([
    providerCostRepo.sumActualDaily(since, until),
    providerCostRepo.sumChargedDaily(since, until),
    providerCostRepo.findFirstActualDay(),
  ]);

  // Per feature: the actual cost of both scopes, the project-scope part for
  // the margin, and the charges.
  const features = new Map<
    string,
    {
      actual: number;
      projectActual: number;
      charged: number;
      calls: number;
      cached: number;
    }
  >();
  const bucket = (feature: string) => {
    let row = features.get(feature);
    if (!row) {
      row = { actual: 0, projectActual: 0, charged: 0, calls: 0, cached: 0 };
      features.set(feature, row);
    }
    return row;
  };

  let unassigned = 0;
  for (const row of actualRows) {
    const target = bucket(row.feature);
    target.actual += row.costUsd;
    target.calls += row.calls;
    target.cached += row.cachedCalls;
    if (row.scope === "project") target.projectActual += row.costUsd;
    else unassigned += row.costUsd;
  }
  for (const row of chargedRows) bucket(row.feature).charged += row.chargedUsd;

  const byFeature: ProviderCostFeatureRow[] = [...features]
    .map(([feature, row]) => ({
      feature,
      actualUsd: roundLedgerUsd(row.actual),
      chargedUsd: roundLedgerUsd(row.charged),
      marginUsd: roundLedgerUsd(row.charged - row.projectActual),
      calls: row.calls,
      cachedCalls: row.cached,
    }))
    .sort((a, b) => b.chargedUsd - a.chargedUsd || b.actualUsd - a.actualUsd);

  // Projects: charged amounts per project, deleted projects folded into one row.
  const projectIds = [
    ...new Set(
      chargedRows
        .map((row) => row.projectId)
        .filter((id): id is number => id !== null),
    ),
  ];
  const identities = new Map(
    (await projectRepo.listIdentityByIds(projectIds)).map((row) => [
      row.id,
      row,
    ]),
  );
  const rowsByKey = new Map<string, ProviderCostProjectRow>();
  for (const row of chargedRows) {
    const identity =
      row.projectId === null ? undefined : identities.get(row.projectId);
    const key = identity ? identity.cuid : "__deleted__";
    let target = rowsByKey.get(key);
    if (!target) {
      target = {
        projectCuid: identity?.cuid ?? null,
        name: identity?.name ?? null,
        deleted: !identity,
        chargedUsd: 0,
        limit: null,
        monthChargedUsd: null,
        byFeature: [],
      };
      rowsByKey.set(key, target);
    }
    target.chargedUsd += row.chargedUsd;
    const existing = target.byFeature.find((f) => f.feature === row.feature);
    if (existing) {
      existing.chargedUsd += row.chargedUsd;
      existing.calls += row.calls;
      existing.cachedCalls += row.cachedCalls;
    } else {
      target.byFeature.push({
        feature: row.feature,
        chargedUsd: row.chargedUsd,
        calls: row.calls,
        cachedCalls: row.cachedCalls,
      });
    }
  }
  // Limit and month-to-date per project: the report's period may be longer or
  // shorter than the month the limit counts over.
  const { day, monthStart } = spendPeriods(now);
  const [settings, monthCharged] = await Promise.all([
    loadSpendSettings(),
    providerCostRepo.sumChargedByProject(
      [...identities.keys()],
      monthStart,
      day,
    ),
  ]);
  const limits = await resolveProjectLimits(
    [...identities.keys()],
    settings.projectMonthlyDefaultUsd,
  );
  for (const [projectId, identity] of identities) {
    const row = rowsByKey.get(identity.cuid);
    if (!row) continue;
    row.limit = limits.get(projectId) ?? null;
    row.monthChargedUsd = roundLedgerUsd(monthCharged.get(projectId) ?? 0);
  }

  const projects = [...rowsByKey.values()]
    .map((row) => ({
      ...row,
      chargedUsd: roundLedgerUsd(row.chargedUsd),
      byFeature: row.byFeature
        .map((f) => ({ ...f, chargedUsd: roundLedgerUsd(f.chargedUsd) }))
        .sort((a, b) => b.chargedUsd - a.chargedUsd),
    }))
    .sort((a, b) => b.chargedUsd - a.chargedUsd);

  const actualUsd = byFeature.reduce((sum, row) => sum + row.actualUsd, 0);
  const chargedUsd = byFeature.reduce((sum, row) => sum + row.chargedUsd, 0);
  const projectActual = [...features.values()].reduce(
    (sum, row) => sum + row.projectActual,
    0,
  );

  return {
    period,
    since,
    recordedSince,
    actualUsd: roundLedgerUsd(actualUsd),
    chargedUsd: roundLedgerUsd(chargedUsd),
    marginUsd: roundLedgerUsd(chargedUsd - projectActual),
    unassignedUsd: roundLedgerUsd(unassigned),
    byFeature,
    projects,
  };
}
