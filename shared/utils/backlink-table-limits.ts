import { BACKLINK_PRICES } from "./backlink-prices";

/**
 * Limits and names of the three backlink tables (RANKH-55).
 *
 * Checked 2026-12-12 on the provider's public documentation, no API call:
 * - `backlinks/backlinks`: `limit` up to 1,000, `offset` up to 20,000, deeper
 *   with `search_after_token` ("all other parameters must match the previous
 *   request"); up to 8 filters; `order_by` up to 3 rules; `regex` up to 1,000
 *   characters (RE2).
 * - `backlinks/referring_domains` and `backlinks/domain_pages`: `limit` up to
 *   1,000; no maximum `offset` is stated and neither takes a token. UNVERIFIED:
 *   the services apply the 20,000 of the first endpoint to all three, so a
 *   page beyond it is a 400 before any call.
 */

export const BACKLINK_TABLE_NAMES = [
  "links",
  "referring_domains",
  "pages",
] as const;
export type BacklinkTableName = (typeof BACKLINK_TABLE_NAMES)[number];

/** Rows per page of the paid tables, as in the domain research tables. */
export const BACKLINK_TABLE_PAGE_SIZES = [50, 100, 200] as const;
export type BacklinkTablePageSize = (typeof BACKLINK_TABLE_PAGE_SIZES)[number];
export const BACKLINK_DEFAULT_PAGE_SIZE: BacklinkTablePageSize = 50;
/** The nested list under a domain row loads this many links per request. */
export const BACKLINK_EXPANSION_PAGE_SIZE: BacklinkTablePageSize = 50;

/** Scopes the tables serve. A folder is not a target of these endpoints. */
export const BACKLINK_TABLE_SCOPES = ["subdomains", "domain", "url"] as const;
/** The top pages are the pages of a domain: not available for one address. */
export const BACKLINK_PAGES_SCOPES = ["subdomains", "domain"] as const;

export const BACKLINK_TABLE_LIMITS = {
  /** Highest `offset` of a request. UNVERIFIED for the two endpoints without a documented maximum. */
  maxOffset: 20_000,
  /** Terms of "contains" and of "does not contain" each. */
  maxTermsPerSide: 10,
  maxTermLength: 200,
  maxSearchLength: 200,
  /** `regex` and `not_regex`, as the provider's filter page states. */
  maxRegexLength: 1_000,
  /** Conditions of one request. */
  maxFilterConditions: BACKLINK_PRICES.maxFilterConditions,
  /** The most rows "Alle laden" reads (owner decision of RANKH-30/55: the cap of the export, bounded by the spend limit). */
  loadAllMaxRows: 50_000,
  /**
   * Rows of one block of "Alle laden". Smaller than the provider's 1,000 so a
   * block of long addresses and anchors stays well below the 5 MB the cache
   * takes per answer (see `backlink-tables-trim.ts`).
   */
  blockRows: { links: 500, referring_domains: 1_000, pages: 500 } as Record<
    BacklinkTableName,
    number
  >,
} as const;

/** Highest page number a pager may ask for at this page size. */
export function maxBacklinkPage(pageSize: number): number {
  return Math.floor(BACKLINK_TABLE_LIMITS.maxOffset / pageSize) + 1;
}
