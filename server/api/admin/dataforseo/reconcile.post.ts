import { requireAdmin } from "~~/server/utils/require-admin";
import { queues } from "~~/server/workers/queues";

// Single global job (no per-project fan-out), same precedent as
// locations-sync.post.ts and the underlying 30-minute cron.
export default defineEventHandler(async (event) => {
  await requireAdmin(event);

  const jobId = `serp-reconcile-manual-${Date.now()}`;
  await queues.serpReconcile.add(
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
