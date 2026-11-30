/* Index state of a page and the facts the rail lists about it. */
import type { RhChipTone } from "./rh-types";
import { displayUrl } from "./prototype-format";

export type PageStatus = {
  statusCode: number | null;
  redirectChain: string[];
  finalUrl: string | null;
  canonicalUrl: string | null;
  metaRobots: string | null;
  robotsBlocked: boolean | null;
};

const decoded = (url: string) => {
  try {
    return decodeURIComponent(url);
  } catch {
    return url;
  }
};

export const comparableUrl = (url: string) =>
  decoded(url)
    .replace(/^https?:\/\//i, "")
    .replace(/\/+$/, "");

const hasNoindexMeta = (metaRobots: string | null | undefined) =>
  metaRobots
    ?.toLowerCase()
    .split(",")
    .map((directive) => directive.trim())
    .includes("noindex") ?? false;

export function pageIndexability(
  status: PageStatus | null,
): "index" | "noindex" | "unknown" {
  if (!status || typeof status.statusCode !== "number") return "unknown";
  if (status.statusCode < 200 || status.statusCode >= 300) return "noindex";
  if (status.robotsBlocked === true) return "noindex";
  if (hasNoindexMeta(status.metaRobots)) return "noindex";
  return status.robotsBlocked === false ? "index" : "unknown";
}

export const statusCodeTone = (code: number | null): RhChipTone => {
  if (typeof code !== "number" || code < 200) return "neutral";
  if (code < 300) return "ok";
  return code < 400 ? "warn" : "bad";
};

/** The kind of answer behind a status code, as an i18n key. */
export const statusCodeKind = (code: number | null) =>
  ({
    ok: "ok",
    warn: "redirect",
    bad: "error",
    neutral: "unknown",
    blue: "unknown",
  })[statusCodeTone(code)];

/** Where the page forwards to: the hops, then the final URL if it differs. */
export function redirectTargets(
  status: PageStatus | null,
  pageUrl: string,
): string[] {
  if (!status) return [];
  const finalDiffers = Boolean(
    status.finalUrl &&
    comparableUrl(status.finalUrl) !== comparableUrl(pageUrl),
  );
  if (status.redirectChain.length === 0 && !finalDiffers) return [];
  return [...status.redirectChain, status.finalUrl].filter(
    (url, index, all): url is string =>
      Boolean(url) && all.indexOf(url) === index,
  );
}

/** Null when no canonical URL was found. */
export function canonicalTarget(status: PageStatus | null, pageUrl: string) {
  if (!status?.canonicalUrl) return null;
  return comparableUrl(status.canonicalUrl) === comparableUrl(pageUrl)
    ? ({ self: true } as const)
    : ({ self: false, url: displayUrl(status.canonicalUrl) } as const);
}
