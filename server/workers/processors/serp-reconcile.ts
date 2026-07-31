import { reconcileSerpTasks } from "#server/services/serp/reconcile";

type SerpReconcileJob = {
  data?: { triggeredBy?: string };
};

/**
 * Adapter: unwraps the BullMQ job payload and calls the service. All logic
 * (the three reconcile sweeps) lives in server/services/serp/reconcile.ts —
 * see that file's doc comment.
 */
export async function processSerpReconcile(_job: SerpReconcileJob) {
  return reconcileSerpTasks();
}
