import type { H3Event } from "h3";

import type { SessionData, SessionLoader } from "~~/shared/types/session";

/**
 * How the server renders a page learns who is asking.
 *
 * The route middleware used to ask Better Auth over HTTP (`/api/auth/get-session`),
 * passing the cookie on and nothing else. Better Auth finds no client address
 * on such a call and counts every person under one shared key per path, so
 * 100 page loads within 10 seconds, from anybody, made the next one answer
 * 429, which the middleware read as "not signed in". Asking in process does not
 * go through that limiter at all, and it is the same check: the HTTP endpoint
 * is `auth.api.getSession` behind the router.
 *
 * One lookup per request, however many middlewares and composables ask.
 */

export type SessionLookup = (headers: Headers) => Promise<SessionData | null>;

export function createSessionLoader(
  event: Pick<H3Event, "headers">,
  lookup: SessionLookup,
): SessionLoader {
  let pending: Promise<SessionData | null> | undefined;
  return () => (pending ??= lookup(event.headers));
}

/**
 * Imported on first use: most requests are assets and API calls that never ask,
 * and the auth module opens its database handle when it loads.
 */
export const lookupSession: SessionLookup = async (headers) => {
  const { auth } = await import("#server/utils/auth");
  return auth.api.getSession({ headers });
};
