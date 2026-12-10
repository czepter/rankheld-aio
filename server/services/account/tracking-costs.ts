import * as projectRepo from "#server/repositories/project.repo";
import { getAccountTrackingSettings } from "#server/services/account/tracking-settings";
import { projectDomain } from "#server/services/serp/constants";
import {
  forecastFromRows,
  listForecastRowsByProject,
} from "#server/services/serp/forecast";
import type { AccountCostOverview } from "~~/shared/utils/account-tracking";
import {
  addUsdRanges,
  roundUsdRange,
  ZERO_USD_RANGE,
} from "~~/shared/utils/serp-cost-estimate";
import { SERP_COST_PRICES_AS_OF } from "~~/shared/utils/serp-cost-prices";

/**
 * Monthly SERP cost forecast over every project the user owns, with the same
 * arithmetic as the per-project forecast (`getProjectMonthlyForecast`) but two
 * tracking queries for all projects together instead of two per project.
 */
export async function getAccountCostOverview(
  userId: string,
): Promise<AccountCostOverview> {
  const [settings, projects] = await Promise.all([
    getAccountTrackingSettings(userId),
    projectRepo.listByUser(userId),
  ]);
  const rowsByProject = await listForecastRowsByProject(
    projects.map((project) => project.id),
  );

  const items = projects.map((project) => {
    const forecast = forecastFromRows(rowsByProject.get(project.id) ?? []);
    return {
      cuid: project.cuid,
      name: project.name,
      domain: projectDomain(project.rootUrl),
      keywords: forecast.keywords,
      total: forecast.total,
      forecast,
    };
  });
  items.sort(
    (a, b) =>
      b.total.typicalUsd - a.total.typicalUsd || a.name.localeCompare(b.name),
  );

  const total = roundUsdRange(
    items.reduce((sum, item) => addUsdRanges(sum, item.total), ZERO_USD_RANGE),
  );
  const budgetUsd = settings.monthlyBudgetUsd;

  return {
    budgetUsd,
    pricesAsOf: SERP_COST_PRICES_AS_OF,
    total,
    keywords: items.reduce((sum, item) => sum + item.keywords, 0),
    overBudget: budgetUsd !== null && total.typicalUsd > budgetUsd,
    projects: items,
  };
}
