import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import { asSystem } from "#server/services/context";
import { requireProjectAccess } from "#server/services/projects/access";
import {
  resolveTrackedKeywordByText,
  type TrackedKeywordMatch,
} from "#server/services/serp/keyword-lookup";
import type { SerpKeywordDevice } from "~~/shared/utils/serp-keyword-normalize";

export type McpRawSerpRankingInput = {
  serpKeywordId?: number;
  projectCuid?: string;
  keyword?: string;
  device?: SerpKeywordDevice;
  limit: number;
};

export type McpRawSerpRankingResult =
  | { status: "found"; rows: serpRankingRepo.SerpRankingRow[] }
  | { status: "not_found" }
  | { status: "ambiguous"; candidates: TrackedKeywordMatch[] };

/**
 * Raw `serp_rankings` rows (the full stored `items` JSON, `topDomain`,
 * `resultCount`, ...) for one technical unit, newest first — the "what did
 * DataForSEO actually return that night" tool for debugging a ranking-alert
 * or matching bug. Operator-only: no ownership check, works standalone by
 * `serpKeywordId` (already known from logs) or scoped by `projectCuid` +
 * `keyword` (+ optional `device` to disambiguate).
 */
export async function getRawSerpRankingForMcp(
  input: McpRawSerpRankingInput,
): Promise<McpRawSerpRankingResult> {
  let serpKeywordId = input.serpKeywordId;

  if (serpKeywordId === undefined) {
    const project = await requireProjectAccess(
      asSystem("mcp-admin-serp-raw"),
      // Validated by the tool's zod schema: serpKeywordId, or projectCuid +
      // keyword, is required.
      input.projectCuid as string,
      "project.read",
    );
    const lookup = await resolveTrackedKeywordByText(
      project.id,
      input.keyword as string,
      input.device,
    );
    if (lookup.status !== "found") return lookup;
    serpKeywordId = lookup.match.serpKeywordId;
  }

  const rows = await serpRankingRepo.listRecentBySerpKeywordId(
    serpKeywordId,
    input.limit,
  );
  if (rows.length === 0) return { status: "not_found" };
  return { status: "found", rows };
}
