import { ROBOTS_TXT_MAX_BYTES } from "#server/infra/outbound/safe-fetch";
import {
  isAllowed,
  parseRobotsTxt,
  type RobotsRules,
} from "#server/services/crawl/robots-txt";
import { parseRobotsSitemapUrls } from "#server/utils/sitemap-detection";

import { follow, type AuditHttp } from "./http";
import { AUDIT_ROBOTS_TOKENS, MAX_START_REDIRECTS } from "./limits";

/** `unreachable` forbids everything. */
export type Robots = { rules: RobotsRules; sitemaps: string[] } | "unreachable";

const NO_RULES = (): Robots => ({ rules: new Map(), sitemaps: [] });

export async function loadRobots(
  http: AuditHttp,
  origin: string,
  hostAllowed: (url: string) => boolean,
): Promise<Robots> {
  const followed = await follow(http, new URL("/robots.txt", origin).href, {
    maxRedirects: MAX_START_REDIRECTS,
    allowed: hostAllowed,
    maxBytes: ROBOTS_TXT_MAX_BYTES,
    readBody: () => true,
  });
  // A redirect chain that never ends means there is no robots.txt (RFC 9309).
  if (followed.kind === "too_many") return NO_RULES();
  if (followed.kind === "refused") return "unreachable";

  const { result } = followed;
  if (result.error) return "unreachable";
  const status = result.finalStatus ?? 0;
  if (status === 429 || status >= 500) return "unreachable";
  if (status < 200 || status > 299 || !result.body) return NO_RULES();

  let text = result.body.toString("utf8");
  // A cut file ends in half a line, which could read as a broader rule.
  if (result.truncated) text = text.slice(0, text.lastIndexOf("\n") + 1);
  return {
    rules: parseRobotsTxt(text),
    sitemaps: parseRobotsSitemapUrls(text, origin),
  };
}

export function robotsAllow(robots: Robots, url: string): boolean {
  return (
    robots !== "unreachable" &&
    isAllowed(robots.rules, AUDIT_ROBOTS_TOKENS, url)
  );
}
