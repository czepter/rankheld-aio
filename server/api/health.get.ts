import type { H3Event } from "h3";

import { getHealthSnapshot } from "#server/services/health/check";
import { requireAdmin } from "~~/server/utils/require-admin";

/**
 * GET /api/health — readiness. Are this container's dependencies reachable?
 *
 * ## Liveness vs readiness
 *
 * Two endpoints, because they answer different questions and a caller that
 * conflates them restarts the wrong thing:
 *
 * - GET /api/health/live — liveness. The process is up and the event loop is
 *   turning. No I/O, always 200. Use it for a supervisor that would *restart*
 *   the container on failure.
 * - GET /api/health (this one) — readiness. Database and Redis are reachable.
 *   200 or 503.
 *
 * The compose `healthcheck:` blocks point at THIS one, deliberately. Coolify's
 * model for a deploy is "the container reports healthy, so the deploy
 * succeeded" — and the failure this whole endpoint exists to make visible is a
 * deploy that boots fine and cannot reach the database. A liveness probe would
 * report that deployment as healthy, which is the status quo we are replacing.
 * The cost is that a database outage marks a running app container unhealthy;
 * that is the correct reading (it cannot serve a single page), and compose's
 * `restart: unless-stopped` does not restart on unhealthy, so it degrades
 * reporting rather than triggering a restart loop.
 *
 * ## What an anonymous caller gets
 *
 * This endpoint cannot be authenticated — Docker's healthcheck has no session
 * — so it is reachable by anyone who can reach the app, and everything it
 * returns is public. Anonymous callers therefore get one field:
 *
 *     { "status": "ok" }   200
 *     { "status": "error" } 503
 *
 * Withheld from anonymous callers, all of which are reconnaissance rather than
 * operations: the migration count and hash (tells an attacker which schema,
 * and therefore which release, is deployed — a version banner by another
 * name), probe latencies (a timing oracle for which backend is degraded),
 * worker counts and heartbeat times (deployment topology), and above all the
 * raw driver error text, which for Postgres and Redis routinely contains
 * hostnames, ports, usernames and database names.
 *
 * An authenticated admin gets the full snapshot, because the person debugging
 * a red deployment needs the connection error, not the word "error". The
 * status code is identical either way, so nothing about the response code
 * depends on who is asking.
 */

/**
 * Admin detection that costs nothing on the healthcheck path.
 *
 * requireAdmin() resolves a better-auth session, which is a database round
 * trip. Docker polls this endpoint every 15 seconds forever and never sends a
 * cookie, so gating on the presence of a credential header keeps the common
 * case at exactly the four probes in the service and nothing else. A caller
 * without credentials was never going to be an admin.
 */
async function isAdminRequest(event: H3Event): Promise<boolean> {
  const hasCredentials =
    Boolean(getHeader(event, "cookie")) ||
    Boolean(getHeader(event, "authorization"));
  if (!hasCredentials) return false;

  try {
    await requireAdmin(event);
    return true;
  } catch {
    // Any failure to prove admin is simply "not an admin". A malformed or
    // expired session must not turn a health check into a 401 — Docker would
    // read that as unhealthy.
    return false;
  }
}

export default defineEventHandler(async (event) => {
  const snapshot = await getHealthSnapshot();

  // Never let a proxy or browser serve a stale health answer.
  setResponseHeader(event, "Cache-Control", "no-store");

  if (snapshot.status !== "ok") {
    setResponseStatus(event, 503);
  }

  if (await isAdminRequest(event)) {
    return snapshot;
  }

  return { status: snapshot.status };
});
