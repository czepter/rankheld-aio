import * as gscConnectionRepo from "#server/repositories/gsc-connection.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import type { EmailLocale } from "#server/emails/i18n";

export type GscAuthExpiredNotificationContext = {
  projectCuid: string;
  projectName: string;
  propertyUrl: string;
  ownerEmail: string;
  ownerName: string;
  ownerLocale: EmailLocale | null;
  mailsEnabled: boolean;
  gscConnectionId: number;
  googleAccountEmail: string;
  connectionUpdatedAt: Date | string;
};

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer): the inner-join
 * context lookup `loadGscAuthExpiredNotificationContext` used to run inline
 * against `#server/db` in server/workers/lib/gsc-auth-expired-notification.ts
 * — moved verbatim (same projection, same join, same predicate) into
 * gsc-property.repo.ts's `findAuthExpiredNotificationContext`, exposed here
 * so the worker file stops importing `#server/db`/`#server/db/schema.postgres`
 * directly. The worker file still exports a same-named
 * `loadGscAuthExpiredNotificationContext` (its characterization test imports
 * it by that name) that now just calls through to this.
 */
/**
 * Records that this property's GSC connection needs the user to reconnect.
 *
 * Called on the same AUTH_ERROR branch that emails the owner. Until spec 1.4
 * that email was the entire interface: the condition was detected, the job was
 * dead-lettered, a mail went out once — and the app's own settings page had no
 * idea, so a user who missed the mail saw a sync that had simply stopped.
 */
export async function markGscConnectionReauthRequired(args: {
  projectId: number;
  projectGscPropertyId: number;
}): Promise<void> {
  const row = await gscPropertyRepo.findAuthExpiredNotificationContext(
    args.projectId,
    args.projectGscPropertyId,
  );
  if (!row?.gscConnectionId) return;

  await gscConnectionRepo.markReauthRequired(row.gscConnectionId);
}

export async function loadGscAuthExpiredNotificationContext(args: {
  projectId: number;
  projectGscPropertyId: number;
}): Promise<GscAuthExpiredNotificationContext | null> {
  const row = await gscPropertyRepo.findAuthExpiredNotificationContext(
    args.projectId,
    args.projectGscPropertyId,
  );
  if (!row) return null;

  return {
    ...row,
    ownerLocale: row.ownerLocale as EmailLocale | null,
  };
}
