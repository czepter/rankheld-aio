import type {
  BacklinkDomainRow,
  BacklinkLinkRow,
  BacklinkPageRow,
} from "~~/shared/types/backlink-tables";
import { cleanOptionalText } from "~~/shared/utils/foreign-content";
import { domainKeyOf } from "~~/shared/utils/domain-key";

/**
 * Readers for the answers of the three backlink table endpoints (RANKH-55).
 * Pure: the gateway stores the provider payload (trimmed, see
 * `backlink-tables-trim.ts`) and parses it again on every read, so a fix here
 * applies to cached rows too. Every value the provider omits stays `null`; a
 * real 0 stays 0. Text from foreign pages is cleaned once, here: control
 * characters and direction overrides are gone, nothing is cut.
 */

export type BacklinkTableAnswer<Row> = {
  /** The provider answered with a result (40102 "no search results" has none). */
  found: boolean;
  rows: Row[];
  /** Rows the filter matches in total; null when the answer has no count. */
  total: number | null;
  /** `search_after_token` for the next block, past the offset limit; links only. */
  nextToken: string | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function bool(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

const TIMESTAMP =
  /^(\d{4}-\d{2}-\d{2})[ T](\d{2})[:-](\d{2})[:-](\d{2})(?:\.\d+)?\s*(Z|[+-]\d{2}:?\d{2})?$/;

/** `2021-10-16 16:46:16 +00:00` as ISO 8601 UTC; anything else is null. */
export function parseProviderTime(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = TIMESTAMP.exec(value.trim());
  if (!match) return null;
  const [, day, hh, mm, ss, zone] = match;
  const offset =
    zone === undefined || zone === "Z"
      ? "Z"
      : zone.length === 5
        ? `${zone.slice(0, 3)}:${zone.slice(3)}`
        : zone;
  const date = new Date(`${day}T${hh}:${mm}:${ss}${offset}`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function firstResult(payload: unknown): Record<string, unknown> | null {
  if (!isRecord(payload) || !Array.isArray(payload.tasks)) return null;
  for (const task of payload.tasks) {
    if (!isRecord(task) || !Array.isArray(task.result)) continue;
    const entry = task.result.find(isRecord);
    if (entry) return entry;
  }
  return null;
}

function readTable<Row>(
  payload: unknown,
  toRow: (item: Record<string, unknown>) => Row,
): BacklinkTableAnswer<Row> {
  const entry = firstResult(payload);
  if (!entry) return { found: false, rows: [], total: 0, nextToken: null };
  const items = Array.isArray(entry.items)
    ? entry.items.filter(isRecord).map(toRow)
    : [];
  const token =
    typeof entry.search_after_token === "string" &&
    entry.search_after_token !== ""
      ? entry.search_after_token
      : null;
  return {
    found: true,
    rows: items,
    total: num(entry.total_count),
    nextToken: token,
  };
}

function relAttributes(item: Record<string, unknown>): string[] {
  if (!Array.isArray(item.attributes)) return [];
  const out = item.attributes
    .map(cleanOptionalText)
    .filter((value): value is string => value !== null);
  return [...new Set(out)];
}

export function parseLinkItem(item: Record<string, unknown>): BacklinkLinkRow {
  const rel = relAttributes(item);
  const dofollow = bool(item.dofollow);
  const sourceDomain = cleanOptionalText(item.domain_from);
  return {
    sourceUrl: cleanOptionalText(item.url_from),
    sourceUrlCut: item.url_from_cut === true,
    sourceTitle: cleanOptionalText(item.page_from_title),
    sourceDomain,
    sourceDomainKey: sourceDomain === null ? null : domainKeyOf(sourceDomain),
    targetUrl: cleanOptionalText(item.url_to),
    targetUrlCut: item.url_to_cut === true,
    anchor: cleanOptionalText(item.anchor),
    nofollow:
      dofollow !== null
        ? !dofollow
        : rel.length > 0
          ? rel.includes("nofollow")
          : null,
    rel,
    isNew: bool(item.is_new),
    isLost: bool(item.is_lost),
    isBroken: bool(item.is_broken),
    linksCount: num(item.links_count),
    domainLinks: num(item.group_count),
    linkAuthority: num(item.page_from_rank),
    sourceDomainRank: num(item.domain_from_rank),
    spamScore: num(item.backlink_spam_score),
    linkRank: num(item.rank),
    firstSeen: parseProviderTime(item.first_seen),
    lastSeen: parseProviderTime(item.last_seen),
  };
}

export function parseDomainItem(
  item: Record<string, unknown>,
): BacklinkDomainRow {
  const domain = cleanOptionalText(item.domain);
  return {
    domain,
    domainKey: domain === null ? null : domainKeyOf(domain),
    backlinks: num(item.backlinks),
    referringPages: num(item.referring_pages),
    rank: num(item.rank),
    spamScore: num(item.backlinks_spam_score),
    firstSeen: parseProviderTime(item.first_seen),
    brokenBacklinks: num(item.broken_backlinks),
    brokenPages: num(item.broken_pages),
  };
}

export function parsePageItem(item: Record<string, unknown>): BacklinkPageRow {
  const summary = isRecord(item.page_summary) ? item.page_summary : {};
  return {
    url: cleanOptionalText(item.page),
    urlCut: item.page_cut === true,
    providerStatus: num(item.status_code),
    backlinks: num(summary.backlinks),
    referringDomains: num(summary.referring_domains),
    rank: num(summary.rank),
    brokenBacklinks: num(summary.broken_backlinks),
    firstSeen: parseProviderTime(summary.first_seen),
  };
}

export type BacklinkLinksAnswer = BacklinkTableAnswer<BacklinkLinkRow>;
export type BacklinkDomainsAnswer = BacklinkTableAnswer<BacklinkDomainRow>;
export type BacklinkPagesAnswer = BacklinkTableAnswer<BacklinkPageRow>;

export function parseBacklinkLinks(payload: unknown): BacklinkLinksAnswer {
  return readTable(payload, parseLinkItem);
}

export function parseBacklinkDomains(payload: unknown): BacklinkDomainsAnswer {
  return readTable(payload, parseDomainItem);
}

export function parseBacklinkPages(payload: unknown): BacklinkPagesAnswer {
  return readTable(payload, parsePageItem);
}
