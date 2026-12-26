/**
 * What nuxt-security allows `/api/**` per client address: 1000 requests in
 * 5 minutes. Kept apart from nuxt.config.ts so a test can run the real limiter
 * with exactly these numbers (server/utils/__tests__/api-rate-limit.test.ts).
 *
 * The page renderer calls the app's own API with `$fetch("/api/...")`. Nitro
 * answers such a call in process, without a connection, so it has no client
 * address, and the renderer passes on the cookie and nothing else. Without the
 * `whiteList` entry below every one of those calls, for every person and every
 * route, was counted in one shared budget (RANKH-152).
 *
 * The empty address is the renderer's alone. nuxt-security reads the address
 * with h3's `getRequestIP`, which returns `event.context.clientAddress` first;
 * server/plugins/00-client-address.ts sets that for every request that comes
 * over a connection, from X-Forwarded-For counted from the right
 * (TRUSTED_PROXY_COUNT, default 1) or else the connection's address
 * (server/utils/client-address.ts). Each in-process call also follows a page
 * request from outside, which is not limited here.
 */
export const apiRateLimiter = {
  tokensPerInterval: 1000,
  interval: 300_000,
  whiteList: [""],
};
