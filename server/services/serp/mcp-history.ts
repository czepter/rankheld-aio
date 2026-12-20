import { requireProjectAccess } from "#server/services/projects/access";
import { getTrackedKeywordDetail } from "#server/services/serp/detail";
import { projectDomain } from "#server/services/serp/constants";
import { resolveTrackedKeywordByText } from "#server/services/serp/keyword-lookup";
import type { SerpKeywordDevice } from "~~/shared/utils/serp-keyword-normalize";
import type { KeywordRankingDetail } from "~~/shared/types/serp-rankings";
import type { TrackedKeywordMatch } from "#server/services/serp/keyword-lookup";

export type McpSerpKeywordHistoryInput = {
  userId: string;
  projectCuid: string;
  trackedKeywordCuid?: string;
  keyword?: string;
  device?: SerpKeywordDevice;
  dateRange: { from: string; to: string };
};

export type McpSerpKeywordHistoryResult =
  | { status: "found"; detail: KeywordRankingDetail }
  | { status: "not_found" }
  | { status: "ambiguous"; candidates: TrackedKeywordMatch[] };

/**
 * MCP-facing wrapper around `getTrackedKeywordDetail`: same ownership check
 * and same data an owner already sees on the SERP tracking detail page, just
 * reachable by keyword text as well as by cuid — an MCP client debugging a
 * ranking alert usually only has the keyword, not its cuid.
 */
export async function getSerpKeywordHistoryForMcp(
  input: McpSerpKeywordHistoryInput,
): Promise<McpSerpKeywordHistoryResult> {
  const project = await requireProjectAccess(
    input.userId,
    input.projectCuid,
    "project.read",
  );

  let trackedKeywordCuid = input.trackedKeywordCuid;
  if (!trackedKeywordCuid) {
    const lookup = await resolveTrackedKeywordByText(
      project.id,
      // Validated by the tool's zod schema: trackedKeywordCuid or keyword is
      // required.
      input.keyword as string,
      input.device,
    );
    if (lookup.status !== "found") return lookup;
    trackedKeywordCuid = lookup.match.trackedKeywordCuid;
  }

  const detail = await getTrackedKeywordDetail(
    project.id,
    projectDomain(project.rootUrl ?? ""),
    trackedKeywordCuid,
    {
      startDate: input.dateRange.from,
      endDate: input.dateRange.to,
      compare: "previous",
    },
  );
  if (!detail) return { status: "not_found" };
  return { status: "found", detail };
}
