import { isIP } from "node:net";

import type { H3Event } from "h3";

/** Our own proxies in front of the app. Production runs behind exactly one. */
export const DEFAULT_TRUSTED_PROXIES = 1;
const MAX_TRUSTED_PROXIES = 10;

/**
 * `TRUSTED_PROXY_COUNT`: how many proxies of our own sit in front of the app.
 * Unset, blank or not a whole number from 0 to 10 means the default of 1. 0
 * means no proxy: the address of the connection counts and X-Forwarded-For is
 * not read.
 */
export function trustedProxyCount(
  raw: string | undefined = process.env.TRUSTED_PROXY_COUNT,
): number {
  const value = raw?.trim() ?? "";
  if (!/^\d{1,2}$/.test(value)) return DEFAULT_TRUSTED_PROXIES;
  const count = Number(value);
  return count <= MAX_TRUSTED_PROXIES ? count : DEFAULT_TRUSTED_PROXIES;
}

/** A valid IPv4 or IPv6 address, IPv4-mapped IPv6 written as IPv4; else undefined. */
export function normalizeAddress(value: string | undefined) {
  const address = value?.trim() ?? "";
  if (!isIP(address)) return undefined;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(address);
  if (mapped && isIP(mapped[1]!) === 4) return mapped[1];
  return address.toLowerCase();
}

function forwardedEntries(header: string | string[] | undefined) {
  const lines = Array.isArray(header) ? header : header ? [header] : [];
  return lines
    .flatMap((line) => line.split(","))
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");
}

/**
 * The address of the client behind a request.
 *
 * Each proxy of ours appends the address it received the request from to
 * X-Forwarded-For, or replaces the header with it. Counted from the right, the
 * `trustedProxies`-th entry is therefore the one our outermost proxy wrote;
 * everything left of it came from the client. With 1 proxy that is the last
 * entry. Headers sent more than once are read in order as one list.
 *
 * With a connection (`peer`), the address of the connection counts when the
 * header is missing, has fewer entries than there are proxies, or the entry is
 * not a valid IP, so such a request never goes without an address.
 *
 * Without a connection the request is one the server made to itself while
 * rendering a page (Nitro answers those in process). Its X-Forwarded-For, if
 * any, is the address this function resolved for the page request, passed on
 * by our own code as the only or last entry. Without one there is no address.
 */
export function resolveClientAddress(
  request: { forwardedFor: string | string[] | undefined; peer?: string },
  trustedProxies: number = trustedProxyCount(),
): string | undefined {
  const entries = forwardedEntries(request.forwardedFor);
  const peer = normalizeAddress(request.peer);
  if (!peer) return normalizeAddress(entries.at(-1));
  if (trustedProxies === 0 || entries.length < trustedProxies) return peer;
  return normalizeAddress(entries[entries.length - trustedProxies]) ?? peer;
}

/**
 * The client address of an h3 request, resolved once per request and kept on
 * the request context. h3's `getRequestIP` returns `event.context.clientAddress`
 * before it looks at any header, so the limiter of nuxt-security sees the same
 * address once this has run.
 */
export function clientAddressOf(event: H3Event): string | undefined {
  const context = event.context;
  if (context.clientAddressResolved) {
    return context.clientAddress as string | undefined;
  }
  const address = resolveClientAddress({
    forwardedFor: event.node.req.headers["x-forwarded-for"],
    peer: event.node.req.socket?.remoteAddress,
  });
  context.clientAddressResolved = true;
  if (address) context.clientAddress = address;
  else delete context.clientAddress;
  return address;
}

/**
 * Resolves the client address and leaves X-Forwarded-For holding only that
 * address, so that every reader of the header (Better Auth, the page renderer
 * passing it on to the app's own API) sees the resolved one. Without an
 * address the header is removed.
 */
export function applyClientAddress(event: H3Event) {
  const address = clientAddressOf(event);
  const headers = event.node.req.headers;
  if (address) headers["x-forwarded-for"] = address;
  else delete headers["x-forwarded-for"];
  // h3 builds `event.headers` from the Node headers once; keep it in step.
  if (address) event.headers.set("x-forwarded-for", address);
  else event.headers.delete("x-forwarded-for");
  return address;
}
