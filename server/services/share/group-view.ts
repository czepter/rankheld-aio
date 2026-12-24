import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { ServiceError } from "#server/services/errors";
import {
  loadTrackedKeywordGroupsWithRules,
  resolveTrackedKeywordGroup,
} from "#server/services/serp/group-resolve";
import { measurementDepthOfProject } from "#server/services/serp/measurement-depth";
import { avgPosition } from "~~/shared/utils/serp-position";
import { loadPositions, newestMeasurement } from "./positions";

import type { ShareGroupData } from "~~/shared/types/share";
import type { ShareViewContext, ShareViewResult } from "./context";

export async function buildGroupView(
  context: ShareViewContext,
  trackedKeywordGroupId: number,
): Promise<ShareViewResult<ShareGroupData>> {
  const groups = await loadTrackedKeywordGroupsWithRules(context.projectId);
  const group = groups.find((entry) => entry.id === trackedKeywordGroupId);
  if (!group) throw new ServiceError(404, "Keyword group not found");

  /* Membership is resolved on every build, so the link follows the group. */
  const tracked = await trackedKeywordRepo.listByProjectOrderedByCreatedAtDesc(
    context.projectId,
  );
  const members = tracked.filter(
    (row) =>
      resolveTrackedKeywordGroup(row.normalizedKeyword, row.groupId, groups)
        ?.id === group.id,
  );
  const positions = await loadPositions(context, members);
  positions.sort(
    (left, right) =>
      (left.position ?? Infinity) - (right.position ?? Infinity) ||
      left.keyword.localeCompare(right.keyword) ||
      left.device.localeCompare(right.device),
  );
  const within = (limit: number) =>
    positions.filter((row) => row.position !== null && row.position <= limit)
      .length;

  return {
    updatedAt: await newestMeasurement(context, members),
    data: {
      name: group.name,
      measurementDepth: await measurementDepthOfProject(context.projectId),
      summary: {
        keywordCount: positions.length,
        averagePosition: avgPosition(positions.map((row) => row.position))
          .value,
        top3: within(3),
        top10: within(10),
        top20: within(20),
        top100: within(100),
      },
      rows: positions.map((row) => ({
        keyword: row.keyword,
        location: row.location,
        device: row.device,
        position: row.position,
        positionUnknown: row.positionUnknown,
        checkedDepth: row.checkedDepth,
        change: row.change,
        rankingUrl: row.rankingUrl,
        lastMeasuredOn: row.lastMeasuredOn,
      })),
    },
  };
}
