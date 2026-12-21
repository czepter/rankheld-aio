import * as pageRepo from "#server/repositories/page-comparison-page.repo";
import * as comparisonRepo from "#server/repositories/page-comparison.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import type { Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import type { PageComparisonListItemDto } from "~~/shared/types/page-comparison";

import { toListItem } from "./dto";

export async function listPageComparisons(
  actor: Actor,
  projectCuid: string,
  keywordCuid: string,
  query: { limit: number; before?: string },
): Promise<{ items: PageComparisonListItemDto[]; nextBefore: string | null }> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const tracked = await trackedKeywordRepo.findByProjectAndCuid(
    project.id,
    keywordCuid,
  );
  if (!tracked) throw new ServiceError(404, "Keyword not found");

  let beforeId: number | undefined;
  if (query.before) {
    const cursor = await comparisonRepo.findByProjectAndCuid(
      project.id,
      query.before,
    );
    if (!cursor || cursor.trackedKeywordId !== tracked.id) {
      throw new ServiceError(404, "Comparison not found");
    }
    beforeId = cursor.id;
  }

  const rows = await comparisonRepo.listByTrackedKeyword(
    project.id,
    tracked.id,
    { limit: query.limit + 1, beforeId },
  );
  const hasMore = rows.length > query.limit;
  const page = rows.slice(0, query.limit);
  const pages = await pageRepo.listByComparisonIds(page.map((row) => row.id));
  const byComparison = Map.groupBy(pages, (row) => row.comparisonId);

  return {
    items: page.map((row) => toListItem(row, byComparison.get(row.id) ?? [])),
    nextBefore: hasMore ? (page.at(-1)?.cuid ?? null) : null,
  };
}
