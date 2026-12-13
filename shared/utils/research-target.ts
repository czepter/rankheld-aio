/**
 * The target of a domain, backlink or brand lookup (RANKH-52, shared with
 * RANKH-53, RANKH-54, RANKH-55 and RANKH-70).
 *
 * Pure: no DNS, no fetch. A target is only ever sent to the provider as a
 * string, so a name that does not resolve is still a valid target. Works in
 * the browser and on the server; the WHATWG `URL` parser does the heavy
 * lifting (lower-casing, international names to their ASCII form, numeric
 * hosts), the rules around it are ours.
 */

export const RESEARCH_SCOPES = [
  "url",
  "folder",
  "domain",
  "subdomains",
] as const;
export type ResearchScope = (typeof RESEARCH_SCOPES)[number];

export const RESEARCH_TARGET_REASONS = [
  "empty",
  "too_long",
  "unsupported_scheme",
  "credentials",
  "ip_address",
  "invalid_domain",
] as const;
export type ResearchTargetReason = (typeof RESEARCH_TARGET_REASONS)[number];

export const RESEARCH_TARGET_MAX_LENGTH = 2048;

/** English fallbacks; the UI has the same reasons under `research.target.reason.*`. */
export const RESEARCH_TARGET_MESSAGES: Record<ResearchTargetReason, string> = {
  empty: "Enter a domain or an address",
  too_long: "The address is too long (at most 2,048 characters)",
  unsupported_scheme: "Only http and https addresses are supported",
  credentials: "The address must not contain a user name or password",
  ip_address: "IP addresses are not supported; enter a domain name",
  invalid_domain: "This is not a valid domain name",
};

export type ResearchTarget = {
  /** Lower case, ASCII, no `www.`, no trailing dot, no port. */
  host: string;
  /**
   * Starts with `/`, no query, no fragment. Empty for `domain` and
   * `subdomains`, and for a bare domain with scope `folder`; `/` for the home
   * page with scope `url`.
   */
  path: string;
  scope: ResearchScope;
  /** What the user is looking at, without scheme: `example.com/blog/`. */
  display: string;
  /**
   * Only with scope `url`: the address as typed, absolute, with its scheme
   * (`https` when none was typed), `www.` and query kept, never credentials,
   * never a fragment. For lookups that need the exact address (RANKH-54).
   */
  address?: string;
};

export type ParsedResearchTarget =
  | { ok: true; target: ResearchTarget }
  | { ok: false; reason: ResearchTargetReason };

export function isResearchScope(value: unknown): value is ResearchScope {
  return (RESEARCH_SCOPES as readonly unknown[]).includes(value);
}

/** Input without a path searches the domain with its subdomains, with a path the folder. */
export function defaultResearchScope(hasPath: boolean): ResearchScope {
  return hasPath ? "folder" : "subdomains";
}

const SCHEME = /^([a-z][a-z0-9+.-]*):(?!\d)/i;
const NON_WEB_SCHEME =
  /^(mailto|tel|sms|javascript|data|urn|about|blob|file|ftp):/i;
const IPV4_LIKE = /^[\d.]+$/;
const LABEL = /^[a-z0-9-]+$/;

function hostOfAuthority(raw: string): string {
  const authority =
    raw.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").split(/[/?#]/)[0] ?? "";
  const withoutCredentials = authority.slice(authority.lastIndexOf("@") + 1);
  return withoutCredentials.toLowerCase();
}

function looksLikeIp(raw: string): boolean {
  const host = hostOfAuthority(raw);
  if (host.startsWith("[")) return true;
  return IPV4_LIKE.test(host.replace(/:\d*$/, "")) && /\d/.test(host);
}

function validHost(host: string): boolean {
  if (host.length === 0 || host.length > 253) return false;
  const labels = host.split(".");
  if (labels.length < 2) return false;
  for (const label of labels) {
    if (label.length === 0 || label.length > 63) return false;
    if (!LABEL.test(label)) return false;
    if (label.startsWith("-") || label.endsWith("-")) return false;
  }
  return !/^\d+$/.test(labels[labels.length - 1]!);
}

/** Path of a parsed URL: no query, no fragment, `/` alone means no path. */
function normalizedPath(pathname: string): string {
  if (pathname === "/" || pathname === "") return "";
  // `%c3%bc` and `%C3%BC` are one address.
  return pathname.replace(/%[0-9a-f]{2}/gi, (escape) => escape.toUpperCase());
}

/**
 * Normalises what a user typed into a target.
 *
 * `https://www.example.com/blog/post?x=1#top` gives host `example.com`, path
 * `/blog/post` and, without an explicit scope, `folder`. A bare domain gives
 * `subdomains`. `domain` and `subdomains` drop the path; `url` on a bare
 * domain is the home page (`/`).
 */
export function parseResearchTarget(
  input: string,
  scope?: ResearchScope,
): ParsedResearchTarget {
  const raw = (input ?? "").trim();
  if (raw === "") return { ok: false, reason: "empty" };
  if (raw.length > RESEARCH_TARGET_MAX_LENGTH) {
    return { ok: false, reason: "too_long" };
  }

  let candidate = raw;
  // `user:pw@host` reads like a scheme; an `@` in the first segment is a login.
  if (
    !/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate) &&
    !NON_WEB_SCHEME.test(candidate) &&
    (candidate.split(/[/?#]/)[0] ?? "").includes("@")
  ) {
    return { ok: false, reason: "credentials" };
  }
  const scheme = SCHEME.exec(candidate);
  if (scheme) {
    const name = scheme[1]!.toLowerCase();
    if (
      (name !== "http" && name !== "https") ||
      !/^[a-z]+:\/\//i.test(candidate)
    ) {
      return { ok: false, reason: "unsupported_scheme" };
    }
  } else if (candidate.startsWith("//")) {
    candidate = `https:${candidate}`;
  } else {
    candidate = `https://${candidate}`;
  }

  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return {
      ok: false,
      reason: looksLikeIp(candidate) ? "ip_address" : "invalid_domain",
    };
  }

  if (url.username !== "" || url.password !== "") {
    return { ok: false, reason: "credentials" };
  }
  if (url.hostname.startsWith("[") || IPV4_LIKE.test(url.hostname)) {
    return { ok: false, reason: "ip_address" };
  }

  let host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (host.startsWith("www.") && host.slice(4).includes("."))
    host = host.slice(4);
  if (!validHost(host)) return { ok: false, reason: "invalid_domain" };

  const typedPath = normalizedPath(url.pathname);
  const chosen = scope ?? defaultResearchScope(typedPath !== "");
  const wide = chosen === "domain" || chosen === "subdomains";
  const path = wide
    ? ""
    : chosen === "url" && typedPath === ""
      ? "/"
      : typedPath;

  const target: ResearchTarget = {
    host,
    path,
    scope: chosen,
    display: `${host}${path}`,
  };
  if (chosen === "url") {
    const absolute = new URL(url.href);
    absolute.hash = "";
    target.address = absolute.href;
  }
  return { ok: true, target };
}

/** Whether `host` is `domain` itself or a name below it. */
export function isHostWithin(host: string, domain: string): boolean {
  const h = host.toLowerCase();
  const d = domain.toLowerCase();
  return h === d || h.endsWith(`.${d}`);
}
