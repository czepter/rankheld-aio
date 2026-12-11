import type { IndexNowKeyRow } from "#server/repositories/indexnow-key.repo";
import {
  indexNowHostsOf,
  INDEXNOW_RECHECK_AFTER_MS,
  type IndexNowHostState,
} from "~~/shared/utils/indexnow";

/** The two hosts of a project, each with whatever state the key row has. */
export function hostsFor(
  rootUrl: string,
  row: Pick<IndexNowKeyRow, "hosts">,
): IndexNowHostState[] {
  return indexNowHostsOf(rootUrl).map(
    (host) =>
      row.hosts.find((state) => state.host === host) ?? {
        host,
        verifiedAt: null,
        lastCheckedAt: null,
        lastError: null,
      },
  );
}

/** Verified hosts whose last check is older than the recheck interval. */
export function isStale(state: IndexNowHostState, now: Date): boolean {
  if (!state.verifiedAt) return false;
  return (
    !state.lastCheckedAt ||
    now.getTime() - new Date(state.lastCheckedAt).getTime() >
      INDEXNOW_RECHECK_AFTER_MS
  );
}
