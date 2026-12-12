import { importSerpPreviewTaskById } from "#server/services/research/serp-preview";

type SerpPreviewImportJob = {
  data: { providerTaskId?: string; triggeredBy?: string };
};

/**
 * Adapter: unwraps the BullMQ job payload and calls the service. The postback
 * route and the pull on read only enqueue the provider task id; fetching the
 * task, resolving goto links and storing the read happen here (RANKH-51).
 */
export async function processSerpPreviewImport(job: SerpPreviewImportJob) {
  const providerTaskId = job.data.providerTaskId;
  if (!providerTaskId) return { ok: false, reason: "no-task-id" };
  return importSerpPreviewTaskById(providerTaskId);
}
