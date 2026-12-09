import { getDomain } from "tldts";

import { ServiceError } from "#server/services/errors";

const MAX_URL_LENGTH = 2048;

/**
 * A sitemap URL the user typed, made into the form the crawler will request.
 * It must be a plain http(s) address on the project's own site: the crawler
 * would drop a sitemap on another domain anyway, and saying so here is kinder
 * than a sitemap that sits in the list and is never read.
 */
export function normalizeSitemapUrl(raw: string, rootUrl: string): string {
  const trimmed = raw.trim();
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new ServiceError(400, "Not a valid URL");
  }
  if (trimmed.length > MAX_URL_LENGTH) {
    throw new ServiceError(400, "URL is too long");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ServiceError(400, "Only http and https URLs can be sitemaps");
  }
  if (url.username || url.password) {
    throw new ServiceError(400, "A sitemap URL cannot carry credentials");
  }
  const own = getDomain(new URL(rootUrl).hostname);
  if (!own || getDomain(url.hostname) !== own) {
    throw new ServiceError(400, "The sitemap must be on the project's site", {
      reason: "other-domain",
    });
  }
  url.hash = "";
  return url.toString();
}
