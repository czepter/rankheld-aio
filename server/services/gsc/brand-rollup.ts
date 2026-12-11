import * as gscBrandDailyRepo from "#server/repositories/gsc-brand-daily.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import { loadBrandSpec } from "#server/services/gsc/brand";
import { monthRanges } from "~~/shared/utils/month-ranges";

export type BrandRollupArgs = {
  projectId: number;
  projectGscPropertyId: number;
  startDate?: string;
  endDate?: string;
};

export type BrandRollupResult =
  | { status: "skipped"; reason: "property-not-found" | "no-terms" | "no-data" }
  | { status: "full"; months: number }
  | {
      status: "incremental" | "up-to-date";
      startDate?: string;
      endDate?: string;
    };

/**
 * Fills `gsc_brand_daily` for one property from the stored query levels.
 *
 * A full rebuild runs when the stored rules hash differs from the current
 * rules, when nothing was built yet, or when an earlier build did not finish:
 * rows of other rules are removed and the whole history is rebuilt month by
 * month. Otherwise only the given days are refreshed (what a sync touched).
 * Because the hash decides, queueing several rebuilds after several rule edits
 * rebuilds once; the later jobs find the state current.
 */
export async function runBrandRollup(
  args: BrandRollupArgs,
): Promise<BrandRollupResult> {
  const properties = await gscPropertyRepo.findByProjectIds([args.projectId]);
  const property = properties.find(
    (row) => row.id === args.projectGscPropertyId,
  );
  if (!property) return { status: "skipped", reason: "property-not-found" };

  const { spec, rulesHash, hasBrandTerms } = await loadBrandSpec(
    args.projectId,
  );
  if (!hasBrandTerms) return { status: "skipped", reason: "no-terms" };

  const bounds = await gscBrandDailyRepo.queryLevelDateBounds(property.id);
  if (!bounds) return { status: "skipped", reason: "no-data" };

  const state = await gscBrandDailyRepo.findRollupState(property.id);
  const fullDue =
    !state || state.rulesHash !== rulesHash || state.status !== "ready";

  if (fullDue) {
    await gscBrandDailyRepo.saveRollupState(property.id, {
      rulesHash,
      status: "building",
    });
    await gscBrandDailyRepo.deleteRowsNotMatchingHash(property.id, rulesHash);

    const ranges = monthRanges(bounds.first, bounds.last);
    for (const range of ranges) {
      await gscBrandDailyRepo.rebuildRange(
        property.id,
        spec,
        rulesHash,
        range.startDate,
        range.endDate,
      );
    }

    await gscBrandDailyRepo.saveRollupState(property.id, {
      rulesHash,
      status: "ready",
    });
    return { status: "full", months: ranges.length };
  }

  if (!args.startDate || !args.endDate) return { status: "up-to-date" };

  const startDate =
    args.startDate < bounds.first ? bounds.first : args.startDate;
  const endDate = args.endDate > bounds.last ? bounds.last : args.endDate;
  if (startDate > endDate) return { status: "up-to-date" };

  // One transaction per month keeps a long sync window from holding a lock on
  // the whole range.
  for (const range of monthRanges(startDate, endDate)) {
    await gscBrandDailyRepo.rebuildRange(
      property.id,
      spec,
      rulesHash,
      range.startDate,
      range.endDate,
    );
  }
  return { status: "incremental", startDate, endDate };
}
