import * as projectRepo from "#server/repositories/project.repo";
import { getAccountTrackingSettings } from "#server/services/account/tracking-settings";
import { serpDepthOfAccount } from "#server/services/serp/depth";
import { projectDomain } from "#server/services/serp/constants";
import { getMeasurementQuota } from "#server/services/serp/measurement-quota";
import {
  forecastFromRows,
  listForecastRowsByProject,
} from "#server/services/serp/forecast";
import { amountsVisibleTo } from "#server/services/spend/amounts-visible";
import {
  getAccountStanding,
  type AccountStanding,
} from "#server/services/spend/account-spend";
import { loadSpendSettings } from "#server/services/spend/limits";
import {
  accountFreeState,
  capStopsEmptyMonth,
  getProjectMonthSummaries,
} from "#server/services/spend/project-spend";
import type {
  AccountCostOverview,
  AccountSpendState,
} from "~~/shared/utils/account-tracking";
import {
  addUsdRanges,
  roundUsdRange,
  ZERO_USD_RANGE,
} from "~~/shared/utils/serp-cost-estimate";
import { SERP_COST_PRICES_AS_OF } from "~~/shared/utils/serp-cost-prices";

function shownAccountSpend(
  standing: AccountStanding,
  visible: boolean,
  now: Date,
  depth: number,
  tooSmall: boolean,
): AccountSpendState {
  const free = accountFreeState(standing, now, depth);
  // The cap is the owner's own, so it and the spend against it always show.
  // Planned and free would give away the prices, so they follow the setting.
  return {
    limitUsd: standing.limitUsd,
    spentUsd: standing.spentUsd,
    plannedUsd: visible ? standing.remainingPlannedUsd : null,
    freeUsd: visible ? standing.freeUsd : null,
    freeUsedUp: free.usedUp,
    resumesOn: free.resumesOn,
    tooSmall,
  };
}

/**
 * Monthly SERP cost forecast over every project the user owns, with the same
 * arithmetic as the per-project forecast (`getProjectMonthlyForecast`) but two
 * tracking queries for all projects together instead of two per project, plus
 * what each project has used of its limit this month.
 */
export async function getAccountCostOverview(
  userId: string,
): Promise<AccountCostOverview> {
  const [settings, projects, visible, quota, depth] = await Promise.all([
    getAccountTrackingSettings(userId),
    projectRepo.listOwnedByUser(userId),
    amountsVisibleTo(userId),
    getMeasurementQuota(userId),
    serpDepthOfAccount(userId),
  ]);
  const ids = projects.map((project) => project.id);
  const now = new Date();
  const standing = await getAccountStanding(userId, now);
  const [rowsByProject, months, spendSettings] = await Promise.all([
    listForecastRowsByProject(ids),
    getProjectMonthSummaries(ids, now, standing),
    loadSpendSettings(),
  ]);

  const computed = projects.map((project) => {
    return {
      project,
      forecast: forecastFromRows(rowsByProject.get(project.id) ?? [], depth),
      month: months.get(project.id)!,
    };
  });
  computed.sort(
    (a, b) =>
      (visible
        ? b.forecast.total.typicalUsd - a.forecast.total.typicalUsd
        : b.forecast.monthlyUnits - a.forecast.monthlyUnits) ||
      a.project.name.localeCompare(b.project.name),
  );

  const total = roundUsdRange(
    computed.reduce(
      (sum, item) => addUsdRanges(sum, item.forecast.total),
      ZERO_USD_RANGE,
    ),
  );
  const budgetUsd = settings.monthlyBudgetUsd;

  return {
    amountsVisible: visible,
    budgetUsd: visible ? budgetUsd : null,
    pricesAsOf: SERP_COST_PRICES_AS_OF,
    total: visible ? total : null,
    quota,
    accountSpend: standing
      ? shownAccountSpend(
          standing,
          visible,
          now,
          depth,
          capStopsEmptyMonth(standing.limitUsd, depth, spendSettings),
        )
      : null,
    keywords: computed.reduce((sum, item) => sum + item.forecast.keywords, 0),
    overBudget: visible && budgetUsd !== null && total.typicalUsd > budgetUsd,
    projects: computed.map(({ project, forecast, month }) => ({
      cuid: project.cuid,
      name: project.name,
      domain: projectDomain(project.rootUrl),
      keywords: forecast.keywords,
      total: visible ? forecast.total : null,
      forecast: visible
        ? forecast
        : { ...forecast, serp: null, volumeUsd: null, total: null },
      monthlyUnits: forecast.monthlyUnits,
      month: {
        spentUsd: visible ? month.spentUsd : null,
        units: month.calls,
        limitUsd: visible ? month.limit.limitUsd : null,
        limitSource: month.limit.source,
        freeLimit: month.freeLimit,
        limitUsedPercent:
          month.limit.limitUsd === null || month.limit.limitUsd <= 0
            ? null
            : Math.round((month.spentUsd / month.limit.limitUsd) * 100),
        reached: month.reached,
        reachedScope: month.reachedScope,
        accountTooSmall: month.accountTooSmall,
        endsOn: month.endsOn,
      },
    })),
  };
}
