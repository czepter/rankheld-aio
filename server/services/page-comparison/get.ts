import * as backlinkRepo from "#server/repositories/page-comparison-backlink.repo";
import * as pageRepo from "#server/repositories/page-comparison-page.repo";
import * as comparisonRepo from "#server/repositories/page-comparison.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import type { Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import { amountsVisibleTo } from "#server/services/spend/amounts-visible";
import type { PageComparisonDto } from "~~/shared/types/page-comparison";

import { buildPageComparisonDto } from "./dto";

export async function getPageComparison(
  actor: Actor,
  projectCuid: string,
  comparisonCuid: string,
  opts: { allTerms?: boolean } = {},
): Promise<PageComparisonDto> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const comparison = await comparisonRepo.findByProjectAndCuid(
    project.id,
    comparisonCuid,
  );
  if (!comparison) throw new ServiceError(404, "Comparison not found");

  const pages = await pageRepo.listByComparison(comparison.id);
  const pageIds = pages.map((page) => page.id);
  const [reads, readCounts, showAmounts, tracked] = await Promise.all([
    backlinkRepo.latestByPageIds(pageIds),
    backlinkRepo.countByPageIds(pageIds),
    amountsVisibleTo(actor),
    trackedKeywordRepo.findByProjectAndId(
      project.id,
      comparison.trackedKeywordId,
    ),
  ]);
  if (!tracked) throw new ServiceError(404, "Comparison not found");

  return buildPageComparisonDto({
    comparison,
    trackedKeywordCuid: tracked.cuid,
    pages,
    reads,
    readCounts,
    showAmounts,
    termLimit: opts.allTerms ? Infinity : undefined,
  });
}
