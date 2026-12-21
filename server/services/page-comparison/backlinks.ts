import * as backlinkRepo from "#server/repositories/page-comparison-backlink.repo";
import * as pageRepo from "#server/repositories/page-comparison-page.repo";
import * as comparisonRepo from "#server/repositories/page-comparison.repo";
import {
  billedUsdOf,
  failureCode,
  stopsTheRun,
  translateBacklinkFailure,
} from "#server/services/backlinks/gate";
import {
  resolveBacklinkRequest,
  type BacklinkResolved,
} from "#server/services/backlinks/input";
import { RunBudget } from "#server/services/backlinks/run-budget";
import type { Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import { fetchBacklinkSummary } from "#server/services/provider/calls/backlinks";
import { backlinkEstimate } from "#server/services/provider/calls/backlinks-price";
import { ProviderError } from "#server/services/provider/errors";
import type {
  ProviderCallEstimate,
  ProviderCallResult,
} from "#server/services/provider/types";
import {
  confirmedCeiling,
  confirmRequired,
  hideEstimate,
  hidingAmounts,
  shownAmount,
  type CostCeiling,
} from "#server/services/spend/owner-amounts";
import type { ComparisonPageRow } from "#server/repositories/page-comparison-page.repo";
import type { BacklinkReadDto } from "~~/shared/types/page-comparison";
import type {
  CostAssumption,
  ShownAmounts,
} from "~~/shared/utils/cost-estimate";
import { BACKLINK_PRICES } from "~~/shared/utils/backlink-prices";

import type { BacklinkSummaryAnswer } from "#server/services/provider/calls/backlinks-parse";

import { backlinkReadDto } from "./dto";

export type ComparisonBacklinksInput = {
  slots?: number[];
  refresh?: boolean;
};

export type ComparisonBacklinksResult = {
  pages: {
    slot: number;
    backlinks: BacklinkReadDto | null;
    failure: string | null;
  }[];
  costUsd: number | null;
};

type Target = { page: ComparisonPageRow; resolved: BacklinkResolved };

type SummaryParams = Parameters<typeof fetchBacklinkSummary.estimate>[1];

const paramsOf = (r: BacklinkResolved): SummaryParams => ({
  target: r.requestTarget,
  includeSpam: false,
});

/**
 * The price of one page; when a retry is held back after a billed failure, the
 * price carries the `retryBlocked` assumption. A refresh is always sent, so it
 * is priced as an uncached request.
 */
async function pageEstimate(
  r: BacklinkResolved,
  refresh: boolean,
): Promise<ProviderCallEstimate> {
  const params = paramsOf(r);
  const estimate: ProviderCallEstimate = refresh
    ? { ...backlinkEstimate(1), cached: false }
    : await fetchBacklinkSummary.estimate(r.ctx, params);
  if (!estimate.cached && (await fetchBacklinkSummary.blocked(r.ctx, params))) {
    return {
      ...estimate,
      assumptions: [...estimate.assumptions, { key: "retryBlocked" }],
    };
  }
  return estimate;
}

function mergeAssumptions(lists: CostAssumption[][]): CostAssumption[] {
  const seen = new Map<string, CostAssumption>();
  for (const assumption of lists.flat()) {
    seen.set(JSON.stringify(assumption), assumption);
  }
  return [...seen.values()];
}

async function sumEstimate(
  targets: Target[],
  refresh: boolean,
): Promise<ProviderCallEstimate> {
  const estimates = await Promise.all(
    targets.map(({ resolved }) => pageEstimate(resolved, refresh)),
  );
  return {
    expectedUsd: estimates.reduce((sum, e) => sum + e.expectedUsd, 0),
    maxUsd: estimates.reduce((sum, e) => sum + e.maxUsd, 0),
    units: estimates.length,
    assumptions: mergeAssumptions(estimates.map((e) => e.assumptions)),
    pricesAsOf: BACKLINK_PRICES.asOf,
    cached: estimates.every((e) => e.cached),
  };
}

async function resolveTargets(
  actor: Actor,
  projectCuid: string,
  comparisonCuid: string,
  slots: number[] | undefined,
): Promise<Target[]> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.spend",
  );
  const comparison = await comparisonRepo.findByProjectAndCuid(
    project.id,
    comparisonCuid,
  );
  if (!comparison) throw new ServiceError(404, "Comparison not found");

  const pages = (await pageRepo.listByComparison(comparison.id)).filter(
    (page) => slots === undefined || slots.includes(page.slot),
  );
  if (pages.length === 0) {
    throw new ServiceError(400, "No page matches the slots", {
      code: "invalid_slots",
    });
  }
  return Promise.all(
    pages.map(async (page) => ({
      page,
      resolved: await resolveBacklinkRequest(actor, projectCuid, {
        target: page.url,
        scope: "url",
      }),
    })),
  );
}

/**
 * What reading the backlinks of the comparison's pages would cost: no provider
 * call and no write. 0 and `cached` when the cache would answer every page.
 */
export async function estimateComparisonBacklinks(
  actor: Actor,
  projectCuid: string,
  comparisonCuid: string,
  input: ComparisonBacklinksInput,
): Promise<ShownAmounts<ProviderCallEstimate>> {
  const targets = await resolveTargets(
    actor,
    projectCuid,
    comparisonCuid,
    input.slots,
  );
  return hideEstimate(
    await sumEstimate(targets, input.refresh === true),
    targets[0]!.resolved.showAmounts,
  );
}

function isKnownFailure(error: unknown): boolean {
  return error instanceof ServiceError || error instanceof ProviderError;
}

type Outcome = {
  slot: number;
  read: backlinkRepo.BacklinkReadRow | null;
  failure: unknown;
};

/**
 * Reads the pages in slot order against one budget. A failure that would hit
 * the next page too (the account, a limit, a timeout) stops the run; the pages
 * left are reported with that failure's code. Other failures cost one page.
 */
async function readPages(
  targets: Target[],
  refresh: boolean,
  budget: RunBudget,
): Promise<Outcome[]> {
  const outcomes: Outcome[] = [];
  let stop: unknown = null;
  const latest = await backlinkRepo.latestByPageIds(
    targets.map(({ page }) => page.id),
  );
  for (const { page, resolved } of targets) {
    if (stop !== null) {
      outcomes.push({ slot: page.slot, read: null, failure: stop });
      continue;
    }
    let result: ProviderCallResult<BacklinkSummaryAnswer>;
    try {
      result = await fetchBacklinkSummary(resolved.ctx, paramsOf(resolved), {
        maxCostUsd: budget.remaining(),
        cache: refresh ? "refresh" : "use",
      });
    } catch (error) {
      budget.add(billedUsdOf(error));
      const failure = translateBacklinkFailure(error);
      if (!isKnownFailure(failure)) throw failure;
      if (stopsTheRun(failure)) stop = failure;
      outcomes.push({ slot: page.slot, read: null, failure });
      continue;
    }
    budget.add(result.costUsd);
    const { values } = result.data;
    // The cache answered with the data the page already shows: not a new read.
    const known = latest.get(page.id);
    if (
      result.cached &&
      known &&
      known.fetchedAt.getTime() === result.fetchedAt.getTime()
    ) {
      outcomes.push({ slot: page.slot, read: known, failure: null });
      continue;
    }
    const read = await backlinkRepo.insertRead({
      pageId: page.id,
      projectId: page.projectId,
      found: result.data.found,
      backlinks: values.backlinks,
      referringDomains: values.referringDomains,
      referringPages: values.referringPages,
      rank: values.rank,
      backlinksSpamScore: values.backlinksSpamScore,
      cached: result.cached,
      costUsd: result.costUsd,
      ledgerEntryId:
        result.cached || result.ledgerEntryId <= 0
          ? null
          : result.ledgerEntryId,
      fetchedAt: result.fetchedAt,
    });
    outcomes.push({ slot: page.slot, read, failure: null });
  }
  return outcomes;
}

/**
 * Reads the backlinks of the comparison's pages and keeps each answer as one
 * more read of its page. The result never touches the score. A request above
 * `maxCostUsd` is 422 `cost_above_max` and nothing is sent. When no page could
 * be read, the first failure is thrown; otherwise a failed page says why.
 */
export async function runComparisonBacklinks(
  actor: Actor,
  projectCuid: string,
  comparisonCuid: string,
  input: ComparisonBacklinksInput & CostCeiling,
): Promise<ComparisonBacklinksResult> {
  return hidingAmounts(actor, async () => {
    const refresh = input.refresh === true;
    const targets = await resolveTargets(
      actor,
      projectCuid,
      comparisonCuid,
      input.slots,
    );
    const showAmounts = targets[0]!.resolved.showAmounts;
    const estimate = await sumEstimate(targets, refresh);
    // Paid reads need the caller's consent; what the cache answers is free.
    const ceiling =
      confirmedCeiling(input, estimate, showAmounts) ??
      (estimate.cached || estimate.maxUsd === 0 ? 0 : undefined);
    if (ceiling === undefined) {
      throw confirmRequired("Confirm the cost first", estimate, showAmounts);
    }
    const budget = new RunBudget(ceiling);
    budget.assertCovers(estimate.maxUsd);

    const outcomes = await readPages(targets, refresh, budget);
    if (outcomes.every((outcome) => outcome.read === null)) {
      throw outcomes[0]!.failure;
    }

    const counts = await backlinkRepo.countByPageIds(
      targets.map(({ page }) => page.id),
    );
    const pageBySlot = new Map<number, ComparisonPageRow>(
      targets.map(({ page }) => [page.slot, page]),
    );
    return {
      pages: outcomes.map(({ slot, read, failure }) => ({
        slot,
        backlinks: read
          ? backlinkReadDto(
              read,
              counts.get(pageBySlot.get(slot)!.id) ?? 1,
              showAmounts,
            )
          : null,
        failure: failure === null ? null : failureCode(failure),
      })),
      costUsd: shownAmount(budget.total, showAmounts),
    };
  });
}
