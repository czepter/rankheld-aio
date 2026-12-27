/**
 * The scheduled reading of the own domain (RANKH-88). Off until the owner
 * switches it on with the monthly cost in view; only then does anything run.
 *
 * The cron side follows the money rules of the backlink archive: the day is
 * claimed before the first request, a reading that may have been billed is
 * not repeated before the next one is due, and a project over its spend limit
 * is skipped and tried again the next day.
 */
import { componentLogger } from "#server/infra/logger";
import { isDataForSeoConfigured } from "#server/infra/provider/dataforseo-http";
import * as domainMetricRepo from "#server/repositories/domain-metric.repo";
import * as domainWatchRepo from "#server/repositories/domain-watch.repo";
import type { ProjectRow } from "#server/repositories/project.repo";
import * as spendSkipRepo from "#server/repositories/spend-skip.repo";
import {
  isBacklinksEnabled,
  translateBacklinkFailure,
} from "#server/services/backlinks/gate";
import { ownHostOf } from "#server/services/backlinks/own-domain";
import { RunBudget } from "#server/services/backlinks/run-budget";
import { asSystem, type Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import { resolveMarket } from "#server/services/research/market";
import { amountsVisibleTo } from "#server/services/spend/amounts-visible";
import { isSpendLimitReachedError } from "#server/services/spend/errors";
import { spendPeriods } from "#server/services/spend/limits";
import {
  confirmedCeiling,
  confirmRequired,
  hideEstimate,
  type CostCeiling,
} from "#server/services/spend/owner-amounts";
import { utcDayOf } from "~~/shared/utils/backlink-archive";
import {
  DOMAIN_WATCH_RUNS,
  isDomainWatchDue,
  type DomainWatchInterval,
} from "~~/shared/utils/domain-metrics";
import { roundUsd } from "~~/shared/utils/serp-cost-estimate";
import type {
  DomainWatchEstimate,
  DomainWatchStatus,
} from "~~/shared/types/domain-metrics";

import { domainAlerts } from "./alerts";
import { mailDomainAlerts } from "./notify";
import { estimateDomain, readDomain, type DomainReadArgs } from "./read";
import { toDomainMetric } from "./view";

const log = componentLogger("domainWatch");

const HISTORY_KEPT_IN_VIEW = 30;

async function readOf(
  actor: Actor,
  project: ProjectRow,
): Promise<DomainReadArgs> {
  const [market, withBacklinks] = await Promise.all([
    resolveMarket(project, {}),
    isBacklinksEnabled(),
  ]);
  return {
    actor,
    projectCuid: project.cuid,
    host: ownHostOf(project),
    market: {
      locationCode: market.nationalLocationCode,
      languageCode: market.languageCode,
    },
    features: { labs: "domain_watch", links: "domain_watch" },
    withBacklinks,
    withLinks: true,
  };
}

export async function getDomainWatch(
  actor: Actor,
  projectCuid: string,
): Promise<DomainWatchStatus> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const domain = ownHostOf(project);
  const [interval, rows, backlinksAvailable] = await Promise.all([
    domainWatchRepo.findInterval(project.id),
    // One more than shown, so the oldest shown row has something to compare with.
    domainMetricRepo.listWatchHistory(
      project.id,
      domain,
      HISTORY_KEPT_IN_VIEW + 1,
    ),
    isBacklinksEnabled(),
  ]);

  return {
    interval,
    domain,
    history: rows.slice(0, HISTORY_KEPT_IN_VIEW).map((row, i) => ({
      ...toDomainMetric(row),
      alerts: domainAlerts(row, rows[i + 1]),
    })),
    backlinksAvailable,
  };
}

/** The monthly cost of `interval`: one reading, as often as it runs. */
async function priceWatch(
  actor: Actor,
  project: ProjectRow,
  interval: DomainWatchInterval,
) {
  // Quote the recurring uncached cost so a warm morning cache entry from
  // `backlink_archive` or an earlier `domain_watch` run never underquotes the
  // monthly commitment.
  const one = await estimateDomain(await readOf(actor, project), {
    cache: "refresh",
  });
  const runs = DOMAIN_WATCH_RUNS[interval];
  return {
    expectedUsd: roundUsd(one.expectedUsd * runs),
    maxUsd: roundUsd(one.maxUsd * runs),
    units: runs,
    assumptions: [],
    pricesAsOf: one.pricesAsOf,
  };
}

export async function estimateDomainWatch(
  actor: Actor,
  projectCuid: string,
  interval: DomainWatchInterval,
): Promise<DomainWatchEstimate> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.spend",
  );
  const estimate = await priceWatch(actor, project, interval);
  return {
    ...hideEstimate(estimate, await amountsVisibleTo(actor)),
    interval,
  };
}

/** Switching on or up is recurring paid work and needs the owner's yes. */
export async function setDomainWatch(
  actor: Actor,
  projectCuid: string,
  input: CostCeiling & { interval: DomainWatchInterval },
): Promise<DomainWatchStatus> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.spend",
  );
  const current = await domainWatchRepo.findInterval(project.id);
  const { interval } = input;

  if (DOMAIN_WATCH_RUNS[interval] > DOMAIN_WATCH_RUNS[current]) {
    const estimate = await priceWatch(actor, project, interval);
    const visible = await amountsVisibleTo(actor);
    const ceiling = confirmedCeiling(input, estimate, visible);
    if (ceiling === undefined) {
      throw confirmRequired(
        "Confirm the monthly cost first",
        estimate,
        visible,
      );
    }
    new RunBudget(ceiling).assertCovers(estimate.maxUsd);
  }

  await domainWatchRepo.setInterval(project.id, interval);
  return getDomainWatch(actor, projectCuid);
}

export async function listDueDomainWatches(
  now: Date = new Date(),
): Promise<{ id: number; cuid: string }[]> {
  const today = utcDayOf(now);
  const due: { id: number; cuid: string }[] = [];
  for (const watch of await domainWatchRepo.listWatched()) {
    const last = await domainMetricRepo.lastWatchDay(watch.projectId);
    if (isDomainWatchDue(watch.interval, last, today)) {
      due.push({ id: watch.projectId, cuid: watch.cuid });
    }
  }
  return due;
}

export type DomainWatchResult =
  | { status: "recorded"; alerts: number }
  | {
      status: "skipped";
      reason:
        | "project_gone"
        | "not_due"
        | "not_configured"
        | "claimed"
        | "spend_limit";
    };

export async function runDomainWatchFor(
  projectCuid: string,
  now: Date = new Date(),
): Promise<DomainWatchResult> {
  const actor = asSystem("domain-watch");
  let project: ProjectRow;
  try {
    project = await requireProjectAccess(actor, projectCuid, "project.spend");
  } catch (error) {
    if (error instanceof ServiceError && error.statusCode === 404) {
      return { status: "skipped", reason: "project_gone" };
    }
    throw error;
  }

  const day = utcDayOf(now);
  const [interval, last] = await Promise.all([
    domainWatchRepo.findInterval(project.id),
    domainMetricRepo.lastWatchDay(project.id),
  ]);
  if (!isDomainWatchDue(interval, last, day)) {
    return { status: "skipped", reason: "not_due" };
  }
  if (!isDataForSeoConfigured()) {
    return { status: "skipped", reason: "not_configured" };
  }

  const read = await readOf(actor, project);
  const claim = await domainMetricRepo.claim({
    projectId: project.id,
    domain: read.host,
    day,
    source: "watch",
    state: "started",
    ...read.market,
  });
  if (!claim) return { status: "skipped", reason: "claimed" };

  let sent = false;
  let values;
  try {
    // The owner agreed to the recurring cost when switching the watch on; the
    // spend limits of the gateway still apply to every call.
    values = await readDomain(read, new RunBudget(undefined), () => {
      sent = true;
    });
  } catch (error) {
    if (sent) await domainMetricRepo.update(claim.id, { state: "failed" });
    else await domainMetricRepo.release(claim.id);

    if (isSpendLimitReachedError(error)) {
      await spendSkipRepo.recordSkips(
        [
          {
            projectId: project.id,
            feature: "domain_watch",
            scope: error.scope,
            periodStart: spendPeriods(now).monthStart,
            units: 1,
          },
        ],
        now,
      );
      return { status: "skipped", reason: "spend_limit" };
    }
    throw translateBacklinkFailure(error);
  }

  await domainMetricRepo.update(claim.id, {
    ...values,
    state: "done",
    fetchedAt: now,
  });

  const [current, previous] = await domainMetricRepo.listWatchHistory(
    project.id,
    read.host,
    2,
  );
  const alerts = current ? domainAlerts(current, previous) : [];
  if (alerts.length > 0) {
    try {
      await mailDomainAlerts(project.id, read.host, alerts, now);
    } catch (error) {
      // The reading is stored and shows the alerts either way.
      log.error({ err: error, projectId: project.id }, "mailing failed");
    }
  }
  return { status: "recorded", alerts: alerts.length };
}
