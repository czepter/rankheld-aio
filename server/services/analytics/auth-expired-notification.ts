import * as gaConnectionRepo from "#server/repositories/ga-connection.repo";
import * as gaPropertyRepo from "#server/repositories/ga-property.repo";
import type { EmailLocale } from "#server/emails/i18n";

export type GaAuthExpiredNotificationContext = {
  projectCuid: string;
  projectName: string;
  propertyName: string;
  ownerEmail: string;
  ownerName: string;
  ownerLocale: EmailLocale | null;
  gaConnectionId: number;
  googleAccountEmail: string;
  connectionUpdatedAt: Date | string;
};

/**
 * Records that the property's connection needs the user to reconnect, so the
 * card, the page detail and the settings can say so. Same as Search Console:
 * the first refusal is kept, later ones do not move the date.
 */
export async function markGaConnectionReauthRequired(args: {
  projectId: number;
  projectGaPropertyId: number;
}): Promise<void> {
  const row = await gaPropertyRepo.findAuthExpiredNotificationContext(
    args.projectId,
    args.projectGaPropertyId,
  );
  if (!row?.gaConnectionId) return;
  await gaConnectionRepo.markReauthRequired(row.gaConnectionId);
}

export async function loadGaAuthExpiredNotificationContext(args: {
  projectId: number;
  projectGaPropertyId: number;
}): Promise<GaAuthExpiredNotificationContext | null> {
  const row = await gaPropertyRepo.findAuthExpiredNotificationContext(
    args.projectId,
    args.projectGaPropertyId,
  );
  if (!row) return null;
  return { ...row, ownerLocale: row.ownerLocale as EmailLocale | null };
}
