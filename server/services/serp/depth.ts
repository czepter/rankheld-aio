import * as quotaRepo from "#server/repositories/account-quota.repo";
import { effectiveSerpDepth } from "#server/infra/serp-depth";

export {
  effectiveSerpDepth,
  instanceSerpDepth,
} from "#server/infra/serp-depth";

/**
 * The SERP depth that applies to an account or a project (RANKH-106). Every
 * reader goes through `effectiveSerpDepth`: the account's own value before the
 * instance value. Nothing is cached, so a change applies from the next
 * measurement and the next read on.
 */

/** Effective depth of one account (owner of projects). */
export async function serpDepthOfAccount(userId: string): Promise<number> {
  const own = await quotaRepo.findSerpDepthByUserIds([userId]);
  return effectiveSerpDepth(own.get(userId));
}

/** Effective depth of each account; every id asked for is in the map. */
export async function serpDepthsOfAccounts(
  userIds: readonly string[],
): Promise<Map<string, number>> {
  const own = await quotaRepo.findSerpDepthByUserIds(userIds);
  return new Map(userIds.map((id) => [id, effectiveSerpDepth(own.get(id))]));
}

/** Effective depth of a project: the one of its current owner. */
export async function serpDepthOfProject(projectId: number): Promise<number> {
  const own = await quotaRepo.findSerpDepthByProjectIds([projectId]);
  return effectiveSerpDepth(own.get(projectId));
}
