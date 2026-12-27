import * as serpMeasurementRepo from "#server/repositories/serp-measurement.repo";
import { isShortList } from "~~/shared/utils/serp-measurement";
import { serpDepthOfProject } from "./depth";

/**
 * Whether an existing measurement row for today (UTC) already satisfies a
 * project's required SERP depth without needing a fresh task: complete
 * (`status === "ok"`) or a short list (`partial` with no failed pages, where
 * asking again would buy the same list), at `depthRequested >= requiredDepth`.
 */
export function measurementSatisfiesDepth(
  measurement: {
    status: string;
    depthRequested: number;
    failedPages?: readonly number[] | null;
  },
  requiredDepth: number,
): boolean {
  return (
    (measurement.status === "ok" || isShortList(measurement)) &&
    measurement.depthRequested >= requiredDepth
  );
}

/**
 * Filters `serpKeywordIds` to the units that still need a first SERP
 * measurement for `projectId` today (UTC). Shared units already measured today
 * as `ok` or short-list at `>= serpDepthOfProject(projectId)` are skipped so
 * adding an existing unit does not post a duplicate paid task or double-charge
 * existing trackers on the same UTC day.
 */
export async function filterUnitsNeedingFirstMeasurement(
  projectId: number,
  serpKeywordIds: readonly number[],
  now = new Date(),
): Promise<number[]> {
  if (serpKeywordIds.length === 0) return [];
  const uniqueIds = [...new Set(serpKeywordIds)];
  const today = now.toISOString().slice(0, 10);
  const [requiredDepth, existing] = await Promise.all([
    serpDepthOfProject(projectId),
    serpMeasurementRepo.listByUnitsOnDate(uniqueIds, today),
  ]);
  const satisfiedIds = new Set(
    existing
      .filter((row) => measurementSatisfiesDepth(row, requiredDepth))
      .map((row) => row.serpKeywordId),
  );
  return serpKeywordIds.filter((id) => !satisfiedIds.has(id));
}
