import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import {
  normalizeSerpKeyword,
  type SerpKeywordDevice,
} from "~~/shared/utils/serp-keyword-normalize";

export type TrackedKeywordMatch = {
  trackedKeywordCuid: string;
  serpKeywordId: number;
  device: SerpKeywordDevice;
  locationCode: number;
  languageCode: string;
};

export type TrackedKeywordLookupResult =
  | { status: "found"; match: TrackedKeywordMatch }
  | { status: "not_found" }
  | { status: "ambiguous"; candidates: TrackedKeywordMatch[] };

const toDevice = (value: string): SerpKeywordDevice =>
  value === "mobile" ? "mobile" : "desktop";

/**
 * Resolve a project's tracked keyword by text (+ optional device), for MCP
 * callers that only have a keyword string, not its cuid/serpKeywordId — the
 * `rankheld_get_serp_keyword_history` and `admin_get_raw_serp_ranking` tools'
 * "keyword" input.
 *
 * Returns a discriminated result rather than throwing: a not-found or
 * ambiguous match is expected input, not a service error, and the MCP error
 * boundary (server/utils/mcp/error-boundary.ts) scrubs thrown `ServiceError`
 * messages down to a fixed generic string per status code — exactly the
 * candidate list an ambiguous match needs to report would be lost that way.
 */
export async function resolveTrackedKeywordByText(
  projectId: number,
  keyword: string,
  device?: SerpKeywordDevice,
): Promise<TrackedKeywordLookupResult> {
  const normalized = normalizeSerpKeyword(keyword);
  const tracked =
    await trackedKeywordRepo.listByProjectOrderedByCreatedAtDesc(projectId);
  const candidates = tracked.filter(
    (row) => row.normalizedKeyword === normalized,
  );
  if (candidates.length === 0) return { status: "not_found" };

  const units = await serpKeywordRepo.findByIds(
    candidates.map((row) => row.serpKeywordId),
  );
  const unitById = new Map(units.map((unit) => [unit.id, unit]));

  const matches: TrackedKeywordMatch[] = [];
  for (const row of candidates) {
    const unit = unitById.get(row.serpKeywordId);
    if (!unit) continue;
    if (device && unit.device !== device) continue;
    matches.push({
      trackedKeywordCuid: row.cuid,
      serpKeywordId: row.serpKeywordId,
      device: toDevice(unit.device),
      locationCode: unit.locationCode,
      languageCode: unit.languageCode,
    });
  }

  const [first, ...rest] = matches;
  if (!first) return { status: "not_found" };
  if (rest.length > 0) return { status: "ambiguous", candidates: matches };
  return { status: "found", match: first };
}
