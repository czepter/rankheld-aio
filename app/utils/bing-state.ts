/*
 * The state of the Bing connection as the data pages read it: which source
 * options exist, whether the reconnect banner shows. The connection card
 * helpers (dot, state, actions) live with `useBingStatus`.
 */

import type { SearchPerformanceSourceInput } from "~~/shared/utils/search-performance-sources";
import type { BingStatus } from "~/composables/useBingStatus";


/** What the source rules need to know of the Bing connection. */
export function bingSourceInput(
  status: BingStatus | null | undefined,
): SearchPerformanceSourceInput {
  return {
    connected: status?.connected === true,
    gate: status?.connected ? status.gate : "missing",
  };
}

/** The source switch shows only when a Bing site is bound to the project. */
export const showsSourceSwitch = (status: BingStatus | null | undefined) =>
  status?.connected === true;

/** Access expired: stored data still shows, with the reconnect banner. */
export const needsBingReconnect = (status: BingStatus | null | undefined) =>
  status?.connected === true && status.gate === "reauth";
