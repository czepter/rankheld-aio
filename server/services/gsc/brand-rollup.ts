import * as gscBrandDailyRepo from "#server/repositories/gsc-brand-daily.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import { loadBrandSpec } from "#server/services/gsc/brand";
import { addDaysIso } from "#server/utils/date-window";
import type { BrandMatchSpec } from "~~/shared/utils/brand-match";
import { monthRanges } from "~~/shared/utils/month-ranges";

export type BrandRollupArgs = {
  projectId: number;
  projectGscPropertyId: number;
  startDate?: string;
  endDate?: string;
};

export type BrandRollupResult =
  | { status: "skipped"; reason: "property-not-found" | "no-terms" | "no-data" }
  | { status: "full"; months: number; passes: number }
  | {
      status: "incremental" | "up-to-date";
      startDate?: string;
      endDate?: string;
    };

/** A rule edit that lands while a rebuild runs triggers another pass, this often at most. */
const MAX_REBUILD_PASSES = 3;

/**
 * Fills `gsc_brand_daily` for one property from the stored query levels.
 *
 * A full rebuild runs when the stored rules hash differs from the current
 * rules, when nothing was built yet, or when an earlier build did not finish:
 * rows of other rules are removed and the history is rebuilt month by month,
 * oldest first. Each finished month is recorded (`built_through`), so a retry
 * or a restart resumes after it. Otherwise only the given days are refreshed
 * (what a sync touched).
 *
 * Rule edits while a rebuild runs are dropped by the queue (one full request
 * waits at most), so the rules are read again when the rebuild ends and
 * another pass runs if they changed. Should an edit still slip in after that
 * last read, the next chart read sees the stale hash and queues a rebuild.
 */
export async function runBrandRollup(
  args: BrandRollupArgs,
): Promise<BrandRollupResult> {
  let result = await runOnce(args);
  if (result.status === "other") return result.result;

  let months = result.months;
  let passes = 1;
  while (passes < MAX_REBUILD_PASSES) {
    const latest = await loadBrandSpec(args.projectId);
    if (latest.rulesHash === result.rulesHash) break;
    // The rules changed under the rebuild: build for the new ones, the
    // requested days are part of the full range again.
    const next = await runOnce({
      projectId: args.projectId,
      projectGscPropertyId: args.projectGscPropertyId,
    });
    passes += 1;
    if (next.status === "other") return next.result;
    months += next.months;
    result = next;
  }
  return { status: "full", months, passes };
}

type OnceResult =
  | { status: "other"; result: BrandRollupResult }
  | { status: "full"; months: number; rulesHash: string };

async function runOnce(args: BrandRollupArgs): Promise<OnceResult> {
  const properties = await gscPropertyRepo.findByProjectIds([args.projectId]);
  const property = properties.find(
    (row) => row.id === args.projectGscPropertyId,
  );
  if (!property) {
    return {
      status: "other",
      result: { status: "skipped", reason: "property-not-found" },
    };
  }

  const { spec, rulesHash, hasBrandTerms } = await loadBrandSpec(
    args.projectId,
  );
  if (!hasBrandTerms) {
    // The last term is gone. A kept "ready" state would let the same rules,
    // added again later, show a split that no sync has refreshed since.
    await gscBrandDailyRepo.clearRollup(property.id);
    return {
      status: "other",
      result: { status: "skipped", reason: "no-terms" },
    };
  }

  const bounds = await gscBrandDailyRepo.queryLevelDateBounds(property.id);
  const state = await gscBrandDailyRepo.findRollupState(property.id);

  if (!bounds) {
    // Nothing to classify yet. Record the empty split as current, so reads
    // report "no data" instead of waiting for a rebuild that has nothing to
    // do; the first sync with query data refreshes its days.
    await gscBrandDailyRepo.deleteRowsNotMatchingHash(property.id, rulesHash);
    await gscBrandDailyRepo.saveRollupState(property.id, {
      rulesHash,
      status: "ready",
      builtThrough: null,
    });
    return {
      status: "other",
      result: { status: "skipped", reason: "no-data" },
    };
  }

  const fullDue =
    !state || state.rulesHash !== rulesHash || state.status !== "ready";

  if (fullDue) {
    const resumeFrom =
      state?.status === "building" &&
      state.rulesHash === rulesHash &&
      state.builtThrough
        ? state.builtThrough
        : null;

    if (!resumeFrom) {
      await gscBrandDailyRepo.saveRollupState(property.id, {
        rulesHash,
        status: "building",
        builtThrough: null,
      });
      await gscBrandDailyRepo.deleteRowsNotMatchingHash(property.id, rulesHash);
    }

    // Days a sync refreshed inside the part that is already built must be
    // rebuilt too: the resume would skip them.
    if (resumeFrom && args.startDate && args.endDate) {
      await rebuildMonths(
        property.id,
        spec,
        rulesHash,
        args.startDate < bounds.first ? bounds.first : args.startDate,
        args.endDate > resumeFrom ? resumeFrom : args.endDate,
      );
    }

    const start = resumeFrom ? addDaysIso(resumeFrom, 1) : bounds.first;
    const ranges = start <= bounds.last ? monthRanges(start, bounds.last) : [];
    for (const range of ranges) {
      await gscBrandDailyRepo.rebuildRange(
        property.id,
        spec,
        rulesHash,
        range.startDate,
        range.endDate,
      );
      await gscBrandDailyRepo.saveRollupState(property.id, {
        rulesHash,
        status: "building",
        builtThrough: range.endDate,
      });
    }

    await gscBrandDailyRepo.saveRollupState(property.id, {
      rulesHash,
      status: "ready",
      builtThrough: null,
    });
    return { status: "full", months: ranges.length, rulesHash };
  }

  if (!args.startDate || !args.endDate) {
    return { status: "other", result: { status: "up-to-date" } };
  }

  const startDate =
    args.startDate < bounds.first ? bounds.first : args.startDate;
  const endDate = args.endDate > bounds.last ? bounds.last : args.endDate;
  if (startDate > endDate) {
    return { status: "other", result: { status: "up-to-date" } };
  }

  await rebuildMonths(property.id, spec, rulesHash, startDate, endDate);
  return {
    status: "other",
    result: { status: "incremental", startDate, endDate },
  };
}

/**
 * One transaction per month keeps a long window from holding a lock on the
 * whole range.
 */
async function rebuildMonths(
  propertyId: number,
  spec: BrandMatchSpec,
  rulesHash: string,
  startDate: string,
  endDate: string,
): Promise<void> {
  if (startDate > endDate) return;
  for (const range of monthRanges(startDate, endDate)) {
    await gscBrandDailyRepo.rebuildRange(
      propertyId,
      spec,
      rulesHash,
      range.startDate,
      range.endDate,
    );
  }
}
