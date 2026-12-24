/**
 * The tracked keywords' rank states as the recommendations read them
 * (RANKH-115). A keyword whose newest list ended early without the own page is
 * unknown, not "not ranking". `previousRank` and `weekAgoRank` need no flag of
 * their own: unknown is null there, and no rule reads a null as a loss.
 */
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { loadCoverage } from "#server/services/serp/coverage";
import { isPositionKnown } from "~~/shared/utils/serp-coverage";

export async function loadRankStates(
  projectId: number,
  domain: string,
  now: Date,
) {
  const rows = await trackedKeywordRepo.listRankStates(projectId, domain, now);
  const measured = rows.flatMap((row) =>
    row.measuredAt === null ? [] : [{ ...row, date: row.measuredAt }],
  );
  const dates = measured.map((row) => row.date).sort();
  const { coverage } = await loadCoverage(
    projectId,
    [...new Set(measured.map((row) => row.serpKeywordId))],
    dates[0] ?? "",
    dates.at(-1) ?? "",
  );

  return rows.map((row) => {
    if (row.measuredAt === null) {
      return { ...row, rankKnown: true, checkedDepth: null };
    }
    const covered = coverage({ ...row, date: row.measuredAt });
    return {
      ...row,
      rankKnown: isPositionKnown(row.rank, covered),
      checkedDepth: covered.checkedDepth,
    };
  });
}
