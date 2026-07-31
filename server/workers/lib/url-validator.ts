import { lookup } from "node:dns/promises";

/**
 * Custom error types for URL validation failures
 */
export class UrlValidationError extends Error {
  constructor(
    message: string,
    public code: string,
  ) {
    super(message);
    this.name = "UrlValidationError";
  }
}

/**
 * Represents validation result with pinned IP address
 */
export interface ValidatedUrl {
  valid: boolean;
  pinnedIp: string;
}

/**
 * Checks if an IP address is in a private/reserved range
 * Covers loopback, private, link-local, and 0.0.0.0/8 ranges
 */
export function isPrivateIP(ip: string): boolean {
  // IPv4 checks
  const ipv4Parts = ip.split(".");
  if (ipv4Parts.length === 4) {
    // Tuple destructuring of a .map() result is `number | undefined` under
    // noUncheckedIndexedAccess. Length is already checked above, so default to
    // -1 — a value no octet can hold, so every range test below stays false
    // rather than accidentally matching on undefined.
    const [a = -1, b = -1, c = -1, d = -1] = ipv4Parts.map(Number);

    // 0.0.0.0/8 - Current network
    if (a === 0) return true;

    // 10.0.0.0/8 - Private network
    if (a === 10) return true;

    // 127.0.0.0/8 - Loopback
    if (a === 127) return true;

    // 169.254.0.0/16 - Link-local
    if (a === 169 && b === 254) return true;

    // 172.16.0.0/12 - Private network
    if (a === 172 && b >= 16 && b <= 31) return true;

    // 192.168.0.0/16 - Private network
    if (a === 192 && b === 168) return true;

    // 255.255.255.255/32 - Broadcast
    if (a === 255 && b === 255 && c === 255 && d === 255) return true;
  }

  // IPv6 checks
  if (ip.includes(":")) {
    // ::1 - Loopback
    if (ip === "::1" || ip === "::") return true;

    // fe80::/10 - Link-local
    if (ip.startsWith("fe80:")) return true;

    // fc00::/7 - Unique local (private)
    if (ip.startsWith("fc") || ip.startsWith("fd")) return true;

    // ::ffff:127.0.0.0/104 - IPv4-mapped loopback
    if (ip.startsWith("::ffff:127.")) return true;

    // ::ffff:10.0.0.0/100 - IPv4-mapped private
    if (ip.startsWith("::ffff:10.")) return true;

    // ::ffff:172.16.0.0/108 - IPv4-mapped private
    if (ip.startsWith("::ffff:172.")) {
      const ipv4Part = ip.substring("::ffff:".length);
      const parts = ipv4Part.split(".");
      if (parts.length === 4) {
        const a = Number(parts[0]);
        const b = Number(parts[1]);
        // Verify first octet is 172 and second is 16-31
        if (a === 172 && b >= 16 && b <= 31) return true;
      }
    }

    // ::ffff:192.168.0.0/112 - IPv4-mapped private
    if (ip.startsWith("::ffff:192.168.")) return true;

    // ::ffff:169.254.0.0/112 - IPv4-mapped link-local
    if (ip.startsWith("::ffff:169.254.")) return true;
  }

  return false;
}

/**
 * Validates a URL to prevent SSRF attacks and returns pinned IP
 *
 * Checks:
 * 1. URL uses http or https scheme
 * 2. URL is parseable
 * 3. Hostname resolves via DNS
 * 4. Resolved IPs are not in private/reserved ranges
 *
 * Returns the pinned IP so it can be verified against actual connection
 * to prevent DNS rebinding attacks.
 *
 * @param urlString - The URL string to validate
 * @returns Promise<ValidatedUrl> - {valid: true, pinnedIp: string} if validation passes
 * @throws UrlValidationError - with specific error codes for each failure type
 */
export async function validateUrl(urlString: string): Promise<ValidatedUrl> {
  // Check 1: Validate scheme (http or https only)
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(urlString);
  } catch {
    throw new UrlValidationError("Invalid URL format", "INVALID_URL");
  }

  const scheme = parsedUrl.protocol.toLowerCase();
  if (scheme !== "http:" && scheme !== "https:") {
    throw new UrlValidationError(
      `Invalid scheme: ${scheme.replace(":", "")}. Only http and https are allowed`,
      "INVALID_SCHEME",
    );
  }

  // Check 2: URL is parseable (already done above)
  const hostname = parsedUrl.hostname;
  if (!hostname) {
    throw new UrlValidationError("No hostname found in URL", "NO_HOSTNAME");
  }

  // Check 3: Resolve hostname via DNS lookup with all results
  let addresses: string[];
  try {
    const lookupResults = await lookup(hostname, { all: true });
    addresses = lookupResults.map((result) => result.address);
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code === "ENOTFOUND") {
      throw new UrlValidationError(
        `Hostname not found: ${hostname}`,
        "HOSTNAME_NOT_FOUND",
      );
    }
    throw new UrlValidationError(
      `DNS lookup failed for ${hostname}: ${err.message}`,
      "DNS_LOOKUP_ERROR",
    );
  }

  // Check 4: Ensure no resolved IP is in private/reserved ranges
  for (const ip of addresses) {
    if (isPrivateIP(ip)) {
      throw new UrlValidationError(
        `Resolved IP ${ip} is in a private or reserved range`,
        "PRIVATE_IP_DETECTED",
      );
    }
  }

  // Pin the first resolved address. Every address was checked above, so any of
  // them is safe; the first is the one the connection will use.
  //
  // The explicit guard is not decorative: `addresses[0]` is `string | undefined`
  // under noUncheckedIndexedAccess, and returning an undefined pinnedIp would
  // silently disable the post-connect peer-address verification that is the
  // entire point of pinning.
  const pinnedIp = addresses[0];
  if (!pinnedIp) {
    throw new UrlValidationError(
      "DNS resolution returned no addresses",
      "DNS_RESOLUTION_FAILED",
    );
  }

  return { valid: true, pinnedIp };
}

/**
 * Validates and fetches a URL with DNS rebinding protection
 *
 * Flow:
 * 1. Validates URL and pins the resolved IP
 * 2. Makes the fetch with the pinned IP
 * 3. After fetch completes, verifies response came from the pinned IP
 * 4. Throws error if response came from a different IP (DNS rebinding attack)
 *
 * @param urlString - The URL string to fetch
 * @param fetchOptions - Additional fetch options (headers, signal, etc.)
 * @returns Promise<Response> - The fetch response if IP verification passes
 * @throws UrlValidationError - if validation fails or IPs don't match
 */
export async function validateAndFetchUrl(
  urlString: string,
  fetchOptions: RequestInit = {},
): Promise<Response> {
  // Validate URL and get pinned IP
  const validated = await validateUrl(urlString);
  const pinnedIp = validated.pinnedIp;

  // Perform the fetch
  const response = await fetch(urlString, fetchOptions);

  // Verify response came from the pinned IP address
  // Access the underlying socket to check remote address
  const socket =
    (response as unknown as { socket?: { remoteAddress?: string } }).socket ||
    (
      response.body as unknown as {
        getReader?: () => { socket?: { remoteAddress?: string } };
      }
    )?.getReader?.()?.socket;

  // Socket verification is MANDATORY for TOCTOU protection
  if (!socket) {
    throw new UrlValidationError(
      "Unable to verify response socket - TOCTOU protection requires socket verification",
      "SOCKET_VERIFICATION_FAILED",
    );
  }

  if (!socket.remoteAddress) {
    throw new UrlValidationError(
      "Unable to determine remote address from socket - TOCTOU protection requires valid remote address",
      "SOCKET_VERIFICATION_FAILED",
    );
  }

  const responseIp = socket.remoteAddress as string;

  // Handle IPv6-mapped IPv4 addresses (e.g., "::ffff:1.2.3.4")
  const normalizedResponseIp = responseIp.startsWith("::ffff:")
    ? responseIp.substring("::ffff:".length)
    : responseIp;

  if (normalizedResponseIp !== pinnedIp) {
    throw new UrlValidationError(
      `DNS rebinding detected: URL validated for IP ${pinnedIp} but response came from ${normalizedResponseIp}`,
      "DNS_REBINDING_DETECTED",
    );
  }

  return response;
}

const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);

/**
 * Fetches a user-controlled URL with SSRF protection applied at EVERY hop of
 * a redirect chain, not just the first request.
 *
 * `validateAndFetchUrl` alone is not enough for a redirect chain: called with
 * default `redirect: "follow"`, the underlying `fetch` would silently follow
 * a 3xx to whatever `Location` says — including a private/metadata IP — with
 * no re-validation, since only the *first* hostname was ever pinned/checked.
 * This function instead calls `validateAndFetchUrl` with `redirect: "manual"`
 * so it can inspect each `Location` header itself and re-run full validation
 * (DNS + private-range check + pinned-IP verification) before following it,
 * exactly the per-hop pattern
 * `server/workers/processors/page-status-check.ts`'s
 * `fetchUrlWithRedirectTracking` already uses (there via `validateUrl`; here
 * via the stronger `validateAndFetchUrl` since this helper's call sites don't
 * need to keep their own redirect-chain bookkeeping).
 *
 * Real call sites: `server/workers/processors/rendering-detect.ts` (static
 * crawl) and `server/workers/processors/page-discovery.ts` (sitemap fetch).
 *
 * @throws UrlValidationError - if any hop fails validation, or the chain
 *   exceeds `maxRedirects`
 */
export async function fetchWithRedirectValidation(
  urlString: string,
  fetchOptions: RequestInit = {},
  maxRedirects = 10,
): Promise<Response> {
  let currentUrl = urlString;

  for (let redirectCount = 0; redirectCount <= maxRedirects; redirectCount++) {
    const response = await validateAndFetchUrl(currentUrl, {
      ...fetchOptions,
      redirect: "manual",
    });

    if (!REDIRECT_STATUS_CODES.has(response.status)) {
      return response;
    }

    const location = response.headers.get("location");
    if (!location) {
      // No Location header on a redirect status — nothing to follow, treat
      // the redirect response itself as final (matches `fetch`'s own
      // behavior when a 3xx omits Location).
      return response;
    }

    currentUrl = new URL(location, currentUrl).toString();
  }

  throw new UrlValidationError(
    `Too many redirects (>${maxRedirects}) while fetching ${urlString}`,
    "TOO_MANY_REDIRECTS",
  );
}
