/**
 * The own domain beside its tracked competitors (RANKH-89). Reading is a paid
 * action the owner confirms; looking at what was read is free.
 */
import * as domainMetricRepo from "#server/repositories/domain-metric.repo";
import * as trackedCompetitorRepo from "#server/repositories/tracked-competitor.repo";
import type { ProjectRow } from "#server/repositories/project.repo";
import {
  isBacklinksEnabled,
  translateBacklinkFailure,
} from "#server/services/backlinks/gate";
import { ownHostOf } from "#server/services/backlinks/own-domain";
import { RunBudget } from "#server/services/backlinks/run-budget";
import type { Actor } from "#server/services/context";
import { requireProjectAccess } from "#server/services/projects/access";
import { resolveMarket } from "#server/services/research/market";
import { amountsVisibleTo } from "#server/services/spend/amounts-visible";
import {
  confirmedCeiling,
  confirmRequired,
  hideEstimate,
  hidingAmounts,
  type CostCeiling,
} from "#server/services/spend/owner-amounts";
import { utcDayOf } from "~~/shared/utils/backlink-archive";
import { DOMAIN_COMPARE_MAX_COMPETITORS } from "~~/shared/utils/domain-metrics";
import { roundUsd } from "~~/shared/utils/serp-cost-estimate";
import type { DomainComparison } from "~~/shared/types/domain-metrics";

import { estimateDomain, readDomain, type DomainReadArgs } from "./read";
import { toDomainMetric } from "./view";

async function domainsOf(project: ProjectRow) {
  const own = ownHostOf(project);
  const competitors = (
    await trackedCompetitorRepo.listDomainsByProject(project.id)
  )
    .map((row) => row.domain)
    .filter((domain) => domain !== own)
    .sort()
    .slice(0, DOMAIN_COMPARE_MAX_COMPETITORS);
  return [own, ...competitors];
}

export async function getDomainComparison(
  actor: Actor,
  projectCuid: string,
): Promise<DomainComparison> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const domains = await domainsOf(project);
  // Newest first, so the first row of a domain is its latest reading.
  const rows = await domainMetricRepo.listDone(project.id, domains);

  return {
    domains: domains.map((domain, index) => {
      const row = rows.find((entry) => entry.domain === domain);
      return {
        domain,
        own: index === 0,
        metric: row ? toDomainMetric(row) : null,
      };
    }),
    backlinksAvailable: await isBacklinksEnabled(),
  };
}

async function readsOf(
  actor: Actor,
  project: ProjectRow,
): Promise<DomainReadArgs[]> {
  const [domains, market, withBacklinks] = await Promise.all([
    domainsOf(project),
    resolveMarket(project, {}),
    isBacklinksEnabled(),
  ]);
  return domains.map((host) => ({
    actor,
    projectCuid: project.cuid,
    host,
    market: {
      locationCode: market.nationalLocationCode,
      languageCode: market.languageCode,
    },
    features: { labs: "domain_research", links: "backlinks" },
    withBacklinks,
    withLinks: false,
  }));
}

async function price(reads: DomainReadArgs[]) {
  const all = await Promise.all(reads.map((read) => estimateDomain(read)));
  return {
    expectedUsd: roundUsd(all.reduce((sum, e) => sum + e.expectedUsd, 0)),
    maxUsd: roundUsd(all.reduce((sum, e) => sum + e.maxUsd, 0)),
    units: all.reduce((sum, e) => sum + e.units, 0),
    assumptions: [],
    pricesAsOf: all[0]!.pricesAsOf,
  };
}

/** What reading all domains now would cost at most. */
export async function estimateDomainComparison(
  actor: Actor,
  projectCuid: string,
) {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.spend",
  );
  const estimate = await price(await readsOf(actor, project));
  return hideEstimate(estimate, await amountsVisibleTo(actor));
}

export async function fetchDomainComparison(
  actor: Actor,
  projectCuid: string,
  input: CostCeiling,
): Promise<DomainComparison> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.spend",
  );
  const reads = await readsOf(actor, project);
  const estimate = await price(reads);

  await hidingAmounts(actor, async () => {
    const visible = await amountsVisibleTo(actor);
    const ceiling = confirmedCeiling(input, estimate, visible);
    if (ceiling === undefined) {
      throw confirmRequired("Confirm the cost first", estimate, visible);
    }
    const budget = new RunBudget(ceiling);
    budget.assertCovers(estimate.maxUsd);

    const day = utcDayOf(new Date());
    // One domain after the other: each is stored as soon as it was paid for.
    for (const read of reads) {
      let values;
      try {
        values = await readDomain(read, budget);
      } catch (error) {
        throw translateBacklinkFailure(error);
      }
      await domainMetricRepo.upsert({
        projectId: project.id,
        domain: read.host,
        day,
        source: "compare",
        state: "done",
        ...read.market,
        ...values,
        fetchedAt: new Date(),
      });
    }
  });

  return getDomainComparison(actor, projectCuid);
}
