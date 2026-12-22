import * as bingConnectionRepo from "#server/repositories/bing-connection.repo";
import * as bingSiteRepo from "#server/repositories/bing-site.repo";
import type { EmailLocale } from "#server/emails/i18n";

export type BingAuthExpiredContext = {
  projectCuid: string;
  projectName: string;
  siteUrl: string;
  ownerEmail: string;
  ownerName: string;
  ownerLocale: EmailLocale | null;
  mailsEnabled: boolean;
  bingConnectionId: number;
  accountEmail: string;
  /** Changes on every reconnect; keys the mail's dedupe. */
  connectionUpdatedAt: Date;
};

export async function loadBingAuthExpiredContext(args: {
  projectId: number;
  siteId: number;
}): Promise<BingAuthExpiredContext | null> {
  const row = await bingSiteRepo.findAuthExpiredNotificationContext(
    args.projectId,
    args.siteId,
  );
  if (!row) return null;
  return {
    projectCuid: row.projectCuid,
    projectName: row.projectName,
    siteUrl: row.siteUrl,
    ownerEmail: row.ownerEmail,
    ownerName: row.ownerName,
    ownerLocale: row.ownerLocale as EmailLocale | null,
    mailsEnabled: row.mailsEnabled,
    bingConnectionId: row.bingConnectionId,
    accountEmail: row.accountEmail,
    connectionUpdatedAt: row.connectionUpdatedAt,
  };
}

/**
 * Records that the connection needs the user to reconnect. The first refusal
 * is kept; later ones do not move the date.
 */
export async function markBingConnectionReauthRequired(
  connectionId: number,
): Promise<void> {
  await bingConnectionRepo.markReauthRequired(connectionId);
}

/** The same mark, found through a site (the worker only knows the site). */
export async function markBingSiteReauthRequired(args: {
  projectId: number;
  siteId: number;
}): Promise<void> {
  const site = await bingSiteRepo.findByIdWithConnection(args.siteId);
  if (!site || site.site.projectId !== args.projectId || !site.connection) {
    return;
  }
  await bingConnectionRepo.markReauthRequired(site.connection.id);
}
