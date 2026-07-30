import { getHealthSnapshot } from "#server/services/health/check";

/**
 * GET /api/health/worker — is at least one workers process alive?
 *
 * The workers container serves no HTTP, so its liveness is published through
 * Redis (see server/services/health/worker-heartbeat.ts) and read here. This
 * is the route an external monitor points at: /api/health deliberately does
 * not fail on a dead worker (the app is fine, and failing it would restart the
 * wrong container), and the full worker detail in that endpoint is admin-only.
 *
 * Same disclosure rule as /api/health: `{ status }` and nothing else. Replica
 * counts and last-seen timestamps are deployment topology, and the anonymous
 * answer to "is the queue running" is one bit. Admins get the detail from
 * /api/health.
 *
 * Shares /api/health's cached snapshot, so polling both costs no more than
 * polling one.
 */
export default defineEventHandler(async (event) => {
  const snapshot = await getHealthSnapshot();

  setResponseHeader(event, "Cache-Control", "no-store");

  if (!snapshot.workers.ok) {
    setResponseStatus(event, 503);
    return { status: "error" as const };
  }

  return { status: "ok" as const };
});
