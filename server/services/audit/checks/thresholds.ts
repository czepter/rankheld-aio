/** The limits the checks judge by. Nowhere else. */

export {
  TITLE_MAX_LENGTH,
  DESCRIPTION_MAX_LENGTH,
} from "~~/shared/utils/audit-limits";
export const TITLE_MIN_LENGTH = 10;
export const DESCRIPTION_MIN_LENGTH = 70;
export const THIN_CONTENT_WORDS = 150;
export const SLOW_RESPONSE_MS = 1_500;
export const DEEP_PAGE_DEPTH = 5;
/** Under this many words an unrendered application shell is suspected. */
export const RENDER_SUSPECT_WORDS = 20;
export const REDIRECT_CHAIN_HOPS = 2;

// How much of a finding is kept.
export const BROKEN_TARGETS_KEPT = 20;
export const DUPLICATE_OTHERS_KEPT = 5;
export const REDIRECT_HOPS_KEPT = 20;
