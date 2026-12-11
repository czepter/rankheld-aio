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

/** The hosts of a project a search engine can be told about at all. */
export function projectHosts(rootUrl: string): string[] {
  return indexNowHostsOf(rootUrl);
}

/** The hosts whose key file is confirmed. */
export function verifiedHosts(hosts: IndexNowHostState[]): string[] {
  return hosts.filter((state) => state.verifiedAt).map((state) => state.host);
}

/**
 * A key file that could not be reached right now (no answer, a 5xx, too many
 * requests) says nothing about whether it is still published. A 404, another
 * key or another kind of content does.
 */
export function isTransientKeyFileError(error: string): boolean {
  if (error === "timeout" || error === "fetch_failed") return true;
  const status = /^http_(\d{3})$/.exec(error)?.[1];
  if (!status) return false;
  const code = Number(status);
  return code >= 500 || code === 429 || code === 408;
}
