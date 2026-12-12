import {
  BACKLINK_PRICES,
  BACKLINK_RANK_SCALE,
} from "~~/shared/utils/backlink-prices";
import { BACKLINK_SPAM_THRESHOLD } from "~~/shared/utils/backlink-figures";
import type { ResearchScope } from "~~/shared/utils/research-target";

/**
 * What a request of the backlinks calls looks like on the wire (RANKH-54,
 * RANKH-55). Pure, so the mapping of scopes, the spam filter and the history
 * range is tested without a database.
 *
 * Field names are the ones of the provider's documentation (read 2026-12-12
 * through a page summary, never exercised against a live account). UNVERIFIED:
 * that a folder address works as a target (the docs name domains, subdomains
 * and pages), the `backlink_spam_score` filter field and its 0 to 100 scale,
 * and which summary figures `backlinks_filters` changes. A wrong name would
 * surface as a provider error or an empty answer, never as a wrong charge,
 * because the ledger records what the provider reports.
 */

export type BacklinkRequestTarget = {
  host: string;
  path: string;
  scope: ResearchScope;
  /**
   * For scope `url` only: the address as typed, absolute, with its scheme,
   * `www.` and query (`ResearchTarget.address` of the shared parser). A folder
   * has none and is asked for as `https://host/path/`.
   */
  address?: string;
};

/** Field a link is filtered by when the spam switch hides high scores. UNVERIFIED scale. */
export const BACKLINK_SPAM_FIELD = "backlink_spam_score";

/**
 * The absolute address of a page or folder. UNVERIFIED: a folder asked for as
 * `https://host/path/` may not be what the provider counts as that folder, and
 * a page on `http://` or under `www.` may be a different page for it.
 */
function absoluteAddress(target: BacklinkRequestTarget, path: string): string {
  return target.address ?? `https://${target.host}${path}`;
}

/**
 * The target as the provider wants it: a domain or subdomain without scheme and
 * `www.`, a page or folder as an absolute address. `domain` is the host alone
 * (`include_subdomains: false`), `subdomains` the host with everything below.
 */
export function backlinkTargetString(target: BacklinkRequestTarget): string {
  switch (target.scope) {
    case "subdomains":
    case "domain":
      return target.host;
    case "folder": {
      const folder = target.path.replace(/\/+$/, "");
      return absoluteAddress(target, `${folder}/`);
    }
    case "url":
      return absoluteAddress(target, target.path === "" ? "/" : target.path);
  }
}

/** The spam switch as a provider filter; no filter when the switch shows all links. */
export function spamFilter(includeSpam: boolean): unknown[] | undefined {
  return includeSpam
    ? undefined
    : [BACKLINK_SPAM_FIELD, "<", BACKLINK_SPAM_THRESHOLD];
}

/** Conditions the request carries: counted against `BACKLINK_PRICES.maxFilterConditions`. */
export function backlinkFilterCount(includeSpam: boolean): number {
  return includeSpam ? 0 : 1;
}

export type BacklinkSummaryParams = {
  target: BacklinkRequestTarget;
  /** The switch on "all": no spam filter. */
  includeSpam: boolean;
};

export type BacklinkSummaryRequest = {
  target: string;
  include_subdomains?: boolean;
  backlinks_filters?: unknown[];
  rank_scale: string;
};

/** The request of `summary`, in a fixed shape so equal requests share a cache row. */
export function buildBacklinkSummaryRequest(
  p: BacklinkSummaryParams,
): BacklinkSummaryRequest {
  const filters = spamFilter(p.includeSpam);
  return {
    target: backlinkTargetString(p.target),
    ...(p.target.scope === "subdomains" || p.target.scope === "domain"
      ? { include_subdomains: p.target.scope === "subdomains" }
      : {}),
    ...(filters ? { backlinks_filters: filters } : {}),
    rank_scale: BACKLINK_RANK_SCALE,
  };
}

export type BacklinkHistoryParams = {
  host: string;
  /** `YYYY-MM-DD`, the first day of the first month asked for. */
  dateFrom: string;
};

export type BacklinkHistoryRequest = {
  target: string;
  date_from: string;
  rank_scale: string;
};

/**
 * `history` takes a domain (no `include_subdomains` field exists), so `domain`
 * and `subdomains` are the same request and share one cache row.
 */
export function buildBacklinkHistoryRequest(
  p: BacklinkHistoryParams,
): BacklinkHistoryRequest {
  return {
    target: p.host.trim().toLowerCase(),
    date_from: p.dateFrom,
    rank_scale: BACKLINK_RANK_SCALE,
  };
}

/**
 * The most rows a history request can answer with: one per month from
 * `dateFrom` to the current month, plus one for a partial month the provider
 * may add. Capped at the rows one request may return.
 */
export function historyMaxRows(
  dateFrom: string,
  now: Date = new Date(),
): number {
  const from = new Date(`${dateFrom}T00:00:00Z`);
  const months =
    (now.getUTCFullYear() - from.getUTCFullYear()) * 12 +
    (now.getUTCMonth() - from.getUTCMonth()) +
    1;
  return Math.min(BACKLINK_PRICES.maxRowsPerRequest, Math.max(1, months) + 1);
}
