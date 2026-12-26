import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

import { classifyAddress } from "./address-policy";

export class UrlValidationError extends Error {
  constructor(
    message: string,
    public code: string,
  ) {
    super(message);
    this.name = "UrlValidationError";
  }
}

export type Resolve = (hostname: string) => Promise<string[]>;

export const resolveAll: Resolve = async (hostname) =>
  (await lookup(hostname, { all: true })).map((result) => result.address);

const ALLOWED_PORTS = new Set(["80", "443"]);

export type CheckedUrl = {
  url: URL;
  /** The address to connect to: the first of the checked answers. */
  address: string;
};

/** Everything that can be decided from the URL text alone. */
export function parseOutboundUrl(urlString: string): URL {
  let url: URL;
  try {
    url = new URL(urlString);
  } catch {
    throw new UrlValidationError("Invalid URL format", "INVALID_URL");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new UrlValidationError(
      `Invalid scheme: ${url.protocol.replace(":", "")}. Only http and https are allowed`,
      "INVALID_SCHEME",
    );
  }
  if (!url.hostname) {
    throw new UrlValidationError("No hostname found in URL", "NO_HOSTNAME");
  }
  if (url.username || url.password) {
    throw new UrlValidationError(
      "URLs with a user name or password are not fetched",
      "CREDENTIALS_IN_URL",
    );
  }

  const port = url.port || (url.protocol === "https:" ? "443" : "80");
  if (!ALLOWED_PORTS.has(port)) {
    throw new UrlValidationError(
      `Port ${port} is not allowed. Only 80 and 443 are fetched`,
      "PORT_NOT_ALLOWED",
    );
  }

  return url;
}

async function addressesOf(url: URL, resolve: Resolve): Promise<string[]> {
  // The URL parser keeps the brackets around an IPv6 literal.
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(hostname)) return [hostname];

  try {
    return await resolve(hostname);
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === "ENOTFOUND") {
      throw new UrlValidationError("Hostname not found", "HOSTNAME_NOT_FOUND");
    }
    // Neither the host nor the resolver's text: the message can be stored.
    throw new UrlValidationError(
      `DNS lookup failed${code ? ` (${code})` : ""}`,
      "DNS_LOOKUP_ERROR",
    );
  }
}

/**
 * Parses, resolves and judges a URL. Throws `UrlValidationError` unless every
 * address the host resolves to is public.
 */
export async function checkUrl(
  urlString: string,
  resolve: Resolve = resolveAll,
): Promise<CheckedUrl> {
  const url = parseOutboundUrl(urlString);
  const addresses = await addressesOf(url, resolve);

  const refused = addresses.find((ip) => classifyAddress(ip) !== "public");
  if (refused !== undefined) {
    throw new UrlValidationError(
      "Resolved address is in a private or reserved range",
      "PRIVATE_IP_DETECTED",
    );
  }

  const address = addresses[0];
  if (!address) {
    throw new UrlValidationError(
      "DNS resolution returned no addresses",
      "DNS_RESOLUTION_FAILED",
    );
  }

  return { url, address };
}
