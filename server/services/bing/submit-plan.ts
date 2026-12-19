import { BING_SUBMIT_MAX_URLS } from "./limits";
import { normalizeIndexNowUrl } from "~~/shared/utils/indexnow";

/** Structurally the `BingSkippedUrl` the log column stores. */
export type BingSkippedUrl = { url: string; reason: string };

export type BingSkipReason =
  "invalid_url" | "other_host" | "duplicate" | "batch_limit";

export type BingSubmissionPlan = {
  accepted: string[];
  skipped: BingSkippedUrl[];
};

/** Host of a verbatim Bing site URL, lower case with port; null when unusable. */
export function hostOfBingSite(siteUrl: string): string | null {
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(siteUrl)
    ? siteUrl
    : `https://${siteUrl}`;
  try {
    const host = new URL(candidate).host.toLowerCase();
    return host || null;
  } catch {
    return null;
  }
}

/**
 * Normalizes the input, drops what Bing would refuse and what is repeated, and
 * cuts the rest at the batch limit. Input order is kept. Nothing here calls
 * Bing, so a preview costs no quota.
 */
export function planBingSubmission(
  urls: string[],
  siteUrl: string,
  maxUrls: number = BING_SUBMIT_MAX_URLS,
): BingSubmissionPlan {
  const siteHost = hostOfBingSite(siteUrl);
  const accepted: string[] = [];
  const skipped: BingSkippedUrl[] = [];
  const seen = new Set<string>();

  for (const raw of urls) {
    const normalized = normalizeIndexNowUrl(raw);
    if (!normalized.ok) {
      skipped.push({ url: raw.trim().slice(0, 2048), reason: "invalid_url" });
      continue;
    }
    if (siteHost === null || normalized.host !== siteHost) {
      skipped.push({ url: normalized.url, reason: "other_host" });
      continue;
    }
    if (seen.has(normalized.url)) {
      skipped.push({ url: normalized.url, reason: "duplicate" });
      continue;
    }
    seen.add(normalized.url);
    if (accepted.length >= maxUrls) {
      skipped.push({ url: normalized.url, reason: "batch_limit" });
      continue;
    }
    accepted.push(normalized.url);
  }
  return { accepted, skipped };
}
