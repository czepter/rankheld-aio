// No `m` or `g` flag: `$` must mean end of string, and `test` must stay stateless.
const RANKHELD_SERP_TAG = /^[^:|]+:\d+$/;

/**
 * Whether a tag has the form Rankheld posts: `${runCuid}:${unitId}`. A filter
 * against other tools on the shared provider account, not authentication.
 */
export function isRankheldSerpTag(tag: string): boolean {
  return RANKHELD_SERP_TAG.test(tag);
}
