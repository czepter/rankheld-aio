import { requireAdmin } from "~~/server/utils/require-admin";
import { getMetricsSnapshot } from "~~/server/utils/metrics";

/**
 * GET /api/admin/metrics
 *
 * Admin-only endpoint that returns real-time observability metrics:
 * - Queue depths, active workers, completed/failed job counts
 * - SSE connection counts (total and per-project)
 * - Cache hit ratio
 *
 * Requires admin role; throws 401/403 otherwise.
 */
export default defineEventHandler(async (event) => {
  await requireAdmin(event);

  try {
    const metrics = await getMetricsSnapshot();

    return {
      success: true,
      data: metrics,
    };
  } catch (error) {
    event.context.logger?.error({ err: error }, "failed to retrieve metrics");

    return {
      success: false,
      error: "Failed to retrieve metrics",
      ...(process.env.NODE_ENV === "development" && {
        details: error instanceof Error ? error.message : String(error),
      }),
    };
  }
});
