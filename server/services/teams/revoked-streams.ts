import { publishMembershipRevoked } from "#server/services/events/project-events";

import type { AccessPair } from "#server/repositories/project-member-removal.repo";

export type RevocationDeps = {
  now?: () => Date;
  /** Closes open event streams of the person; replaced in tests. */
  publishRevoked?: typeof publishMembershipRevoked;
};

/** After the commit: closes the event streams of exactly these pairs. */
export async function closeStreams(
  lost: readonly AccessPair[],
  deps: RevocationDeps,
): Promise<void> {
  const publish = deps.publishRevoked ?? publishMembershipRevoked;
  await Promise.all(lost.map((pair) => publish(pair.projectId, pair.userId)));
}
