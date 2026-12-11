export type GscPropertyType = "domain" | "url-prefix";

const DOMAIN_PREFIX = "sc-domain:";

/**
 * Whether a URL is covered by a Search Console property. Google refuses to
 * inspect anything else, so the check runs before a request is spent.
 *
 * - `domain`: the host is the property's domain or one of its subdomains,
 *   any scheme. `propertyUrl` may carry the `sc-domain:` prefix Google uses.
 * - `url-prefix`: scheme and host are equal (case does not matter there) and
 *   the path starts with the prefix's path (case matters there).
 */
export function isUrlInProperty(
  url: string,
  propertyUrl: string,
  propertyType: GscPropertyType,
): boolean {
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    return false;
  }
  if (target.protocol !== "http:" && target.protocol !== "https:") {
    return false;
  }

  if (propertyType === "domain") {
    const domain = (
      propertyUrl.startsWith(DOMAIN_PREFIX)
        ? propertyUrl.slice(DOMAIN_PREFIX.length)
        : propertyUrl
    )
      .trim()
      .toLowerCase();
    if (domain === "") return false;
    const host = target.hostname.toLowerCase();
    return host === domain || host.endsWith(`.${domain}`);
  }

  let prefix: URL;
  try {
    prefix = new URL(propertyUrl);
  } catch {
    return false;
  }
  return (
    target.protocol === prefix.protocol &&
    target.host === prefix.host &&
    `${target.pathname}${target.search}`.startsWith(
      `${prefix.pathname}${prefix.search}`,
    )
  );
}

/** The type a stored property URL implies, for callers that do not hold it. */
export function propertyTypeOf(propertyUrl: string): GscPropertyType {
  return propertyUrl.startsWith(DOMAIN_PREFIX) ? "domain" : "url-prefix";
}
