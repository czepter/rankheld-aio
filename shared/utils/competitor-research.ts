/**
 * Pure rules of competitor discovery and keyword gap (RANKH-53): what a keyword
 * list, a domain and an excluded domain may look like. The service refuses with
 * these before it sends anything paid, and the page can show the same message
 * while typing. Works in the browser and on the server.
 */

import {
  DISCOVERY_MAX_EXCLUDED_DOMAINS,
  DISCOVERY_MAX_KEYWORDS,
  DISCOVERY_MAX_KEYWORD_LENGTH,
  DISCOVERY_RESULT_TYPES,
  DEFAULT_DISCOVERY_RESULT_TYPES,
  type DiscoveryResultType,
} from "../types/competitor-research";
import { parse as parseHost } from "tldts";

import { GENERAL_SITE_DOMAINS, GENERAL_SITE_NAMES } from "./general-sites";
import {
  RESEARCH_TARGET_MESSAGES,
  parseResearchTarget,
  type ResearchTargetReason,
} from "./research-target";
import { normalizeSerpKeyword } from "./serp-keyword-normalize";
import { hasUnsafeText } from "./text-safety";

/** A request error in transport-free form; the service turns it into a ServiceError. */
export type CompetitorInputError = {
  status: number;
  code: string;
  message: string;
  data?: Record<string, unknown>;
};

export type ParsedKeywords =
  { ok: true; keywords: string[] } | ({ ok: false } & CompetitorInputError);

/**
 * 1 to 100 keywords from lines (or an array): trimmed, normalised with
 * `normalizeSerpKeyword`, duplicates removed (they count once), each at most 200
 * characters. A keyword over the length or a 101st keyword is refused, never
 * cut. The result is sorted: the order of the list is not part of the question,
 * so the same list in another order is the same request and the same cache row.
 */
export function parseDiscoveryKeywords(input: unknown): ParsedKeywords {
  const raw = Array.isArray(input)
    ? input
    : typeof input === "string"
      ? input.split(/\r?\n/)
      : null;
  if (raw === null) {
    return fail(400, "invalid_keywords", "Keywords are required");
  }
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") {
      return fail(400, "invalid_keywords", "Keywords must be text");
    }
    const trimmed = item.trim();
    if (trimmed === "") continue;
    if (trimmed.length > DISCOVERY_MAX_KEYWORD_LENGTH) {
      return fail(
        400,
        "keyword_too_long",
        `A keyword is at most ${DISCOVERY_MAX_KEYWORD_LENGTH} characters`,
      );
    }
    if (hasUnsafeText(trimmed)) {
      return fail(
        400,
        "invalid_keyword",
        "A keyword contains control characters or broken text",
      );
    }
    const keyword = normalizeSerpKeyword(trimmed);
    if (keyword === "") continue;
    seen.add(keyword);
  }
  if (seen.size === 0) {
    return fail(400, "invalid_keywords", "Enter at least one keyword");
  }
  if (seen.size > DISCOVERY_MAX_KEYWORDS) {
    return fail(
      400,
      "too_many_keywords",
      `At most ${DISCOVERY_MAX_KEYWORDS} keywords per search`,
      { limit: DISCOVERY_MAX_KEYWORDS },
    );
  }
  return { ok: true, keywords: [...seen].sort() };
}

export type ParsedResultTypes =
  | { ok: true; types: DiscoveryResultType[] }
  | ({ ok: false } & CompetitorInputError);

/** At least one result type; unknown ones are refused. Sorted and distinct (part of the cache key). */
export function parseResultTypes(input: unknown): ParsedResultTypes {
  if (input === undefined) {
    return { ok: true, types: [...DEFAULT_DISCOVERY_RESULT_TYPES].sort() };
  }
  if (!Array.isArray(input) || input.length === 0) {
    return fail(400, "invalid_result_types", "Choose at least one result type");
  }
  const types = new Set<DiscoveryResultType>();
  for (const item of input) {
    if (!(DISCOVERY_RESULT_TYPES as readonly unknown[]).includes(item)) {
      return fail(400, "invalid_result_types", "Unknown result type");
    }
    types.add(item as DiscoveryResultType);
  }
  return { ok: true, types: [...types].sort() };
}

export type ParsedHost =
  | { ok: true; host: string }
  | { ok: false; reason: ResearchTargetReason | "has_path" };

/**
 * A domain, on domain level: what `parseResearchTarget` makes of it, with a
 * path refused instead of dropped (a folder is not a domain, and nothing is cut
 * silently). Internationalised names come out in their ASCII form.
 */
export function parseDomainInput(input: unknown): ParsedHost {
  if (typeof input !== "string") return { ok: false, reason: "empty" };
  if (hasUnsafeText(input)) return { ok: false, reason: "invalid_domain" };
  const parsed = parseResearchTarget(input);
  if (!parsed.ok) return parsed;
  if (parsed.target.path !== "") return { ok: false, reason: "has_path" };
  return { ok: true, host: parsed.target.host };
}

export const DOMAIN_INPUT_MESSAGES: Record<
  ResearchTargetReason | "has_path",
  string
> = {
  ...RESEARCH_TARGET_MESSAGES,
  has_path: "Enter a domain without a path",
};

/**
 * The form two domains are compared in: both sides go through
 * `parseResearchTarget`, so `bücher.de`, `BÜCHER.de` and `xn--bcher-kva.de`
 * are one domain, with or without `www.`. Text the parser refuses is compared
 * as lower case, so it can still be matched against itself.
 */
export function comparableHost(domain: string): string {
  const parsed = parseResearchTarget(domain, "subdomains");
  return parsed.ok ? parsed.target.host : domain.trim().toLowerCase();
}

/** Whether `host` is `domain` or a name below it, both compared in their parsed form. */
export function isWithinDomain(host: string, domain: string): boolean {
  const h = comparableHost(host);
  const d = comparableHost(domain);
  return h === d || h.endsWith(`.${d}`);
}

export type ParsedDomainList =
  { ok: true; hosts: string[] } | ({ ok: false } & CompetitorInputError);

/**
 * A list of domains (excluded domains, gap competitors): normalised, duplicates
 * removed and counted once, in the order given. More than `max` distinct
 * domains is refused, not cut.
 */
export function parseDomainList(
  input: unknown,
  options: {
    max: number;
    min?: number;
    tooManyCode: string;
    tooManyMessage: string;
    invalidCode: string;
  },
): ParsedDomainList {
  if (input === undefined || input === null) {
    return options.min && options.min > 0
      ? fail(400, options.invalidCode, "Domains are required")
      : { ok: true, hosts: [] };
  }
  if (!Array.isArray(input)) {
    return fail(400, options.invalidCode, "Domains must be a list");
  }
  const hosts: string[] = [];
  const seen = new Set<string>();
  for (const item of input) {
    if (typeof item === "string" && item.trim() === "") continue;
    const parsed = parseDomainInput(item);
    if (!parsed.ok) {
      return fail(
        400,
        options.invalidCode,
        DOMAIN_INPUT_MESSAGES[parsed.reason],
        {
          reason: parsed.reason,
          domain: typeof item === "string" ? item : null,
        },
      );
    }
    if (seen.has(parsed.host)) continue;
    seen.add(parsed.host);
    hosts.push(parsed.host);
  }
  if (hosts.length > options.max) {
    return fail(400, options.tooManyCode, options.tooManyMessage, {
      limit: options.max,
    });
  }
  if (options.min !== undefined && hosts.length < options.min) {
    return fail(400, options.invalidCode, "Enter at least one domain");
  }
  return { ok: true, hosts };
}

export function parseExcludedDomains(input: unknown): ParsedDomainList {
  return parseDomainList(input, {
    max: DISCOVERY_MAX_EXCLUDED_DOMAINS,
    tooManyCode: "too_many_excluded_domains",
    tooManyMessage: `At most ${DISCOVERY_MAX_EXCLUDED_DOMAINS} excluded domains`,
    invalidCode: "invalid_excluded_domain",
  });
}

function fail(
  status: number,
  code: string,
  message: string,
  data?: Record<string, unknown>,
): { ok: false } & CompetitorInputError {
  return { ok: false, status, code, message, ...(data ? { data } : {}) };
}

/**
 * A directory, marketplace, platform or search engine, on any country domain
 * for the big names (`google.de`, `ebay.co.uk`). A mark for the page: such a
 * domain is rarely a competitor, but it is never removed from the answer.
 */
export function isGeneralSite(host: string): boolean {
  const comparable = comparableHost(host);
  if (
    GENERAL_SITE_DOMAINS.some((domain) => isWithinDomain(comparable, domain))
  ) {
    return true;
  }
  const name = parseHost(comparable).domainWithoutSuffix;
  return name !== null && GENERAL_SITE_NAMES.includes(name);
}
