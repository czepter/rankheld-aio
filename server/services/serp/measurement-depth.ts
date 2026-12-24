import { DEFAULT_SERP_DEPTH } from "#server/services/serp/constants";

/**
 * The measurement depth that applies to a project's account: how deep a list
 * must reach to count as complete (RANKH-115).
 *
 * Today every account measures at the instance depth. RANKH-106 brings a depth
 * per account (`serpDepthOfProject` in services/serp/depth.ts); once it is on
 * dev, this function returns that and nothing else changes. Every reader asks
 * here, never `DEFAULT_SERP_DEPTH` directly.
 */
export async function measurementDepthOfProject(
  _projectId: number,
): Promise<number> {
  return DEFAULT_SERP_DEPTH;
}
