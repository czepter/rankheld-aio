import { requireAdmin } from "~~/server/utils/require-admin";
import { queues } from "~~/server/workers/queues";

// Single global job (no per-project fan-out), so this bypasses the
// per-project worker-task-schedules trigger and enqueues directly — same
// precedent as the daily-serp-tracking cron, which has no admin-manual entry.
export default defineEventHandler(async (event) => {
  await requireAdmin(event);

  const jobId = `dataforseo-locations-sync-manual-${Date.now()}`;
  await queues.dataforseoLocationsSync.add(
    jobId,
    { triggeredBy: "admin-manual" },
    {
      attempts: 2,
      backoff: { type: "exponential", delay: 5000 },
      removeOnComplete: true,
    },
  );

  return { queued: true, jobId };
});
