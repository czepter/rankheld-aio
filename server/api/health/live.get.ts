/**
 * GET /api/health/live — liveness. The HTTP server is accepting connections
 * and the event loop is turning; that is the entire claim.
 *
 * No I/O of any kind, so it cannot be made to fail by a dependency and cannot
 * be used to generate load. Anything that would restart the container on
 * failure should probe this, not /api/health — see the header of
 * server/api/health.get.ts for why the compose healthchecks probe readiness
 * instead.
 */
export default defineEventHandler((event) => {
  setResponseHeader(event, "Cache-Control", "no-store");
  return { status: "ok" as const };
});
