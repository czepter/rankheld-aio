/**
 * The one function that decides which SERP depth applies (RANKH-106): the
 * account's own value, otherwise the instance value from
 * `DATAFORSEO_SERP_DEPTH` (20 when unset). Read on every call, so a changed
 * account value applies from the next measurement on, without a restart.
 *
 * In infra, not in a service, because the repositories that cut stored
 * results to a viewer's depth need it too.
 */

/** The instance depth, from the environment. */
export function instanceSerpDepth(): number {
  return Number(process.env.DATAFORSEO_SERP_DEPTH) || 20;
}

/** Account before instance. `null`/`undefined`: the account has no own value. */
export function effectiveSerpDepth(
  accountDepth: number | null | undefined,
): number {
  return accountDepth ?? instanceSerpDepth();
}
