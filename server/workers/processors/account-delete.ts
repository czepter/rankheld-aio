import { runAccountDeletion } from "#server/services/admin/account-deletion";

/** Deletes one account with all its data (RANKH-109). Resumable. */
export async function processAccountDelete(job: { data: unknown }) {
  const { userId } = job.data as { userId: string };
  return runAccountDeletion(userId);
}
