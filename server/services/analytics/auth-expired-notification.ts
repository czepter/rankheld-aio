import * as tokenConnectionRepo from "#server/repositories/analytics-token-connection.repo";
import * as gaConnectionRepo from "#server/repositories/ga-connection.repo";
import * as analyticsSourceRepo from "#server/repositories/analytics-source.repo";
import type { EmailLocale } from "#server/emails/i18n";

import { mayConnectAnalytics } from "./connect-access";
import { analyticsSource } from "./providers/registry";

export type AnalyticsAuthExpiredContext = {
  projectCuid: string;
  projectName: string;
  propertyName: string;
  ownerEmail: string;
  /** Off: the owner cannot reconnect, so no mail asks for it. */
  ownerMayConnect: boolean;
  ownerName: string;
  ownerLocale: EmailLocale | null;
  mailsEnabled: boolean;
  /** The product name of the source. */
  sourceName: string;
  /** Which connection the mail is about; exactly one of the two is set. */
  gaConnectionId: number | null;
  tokenConnectionId: number | null;
  /** The Google account or the token connection's address. */
  accountLabel: string;
};

/**
 * Records that the source's connection needs the user to reconnect, so the
 * card, the page detail and the settings can say so. Same as Search Console:
 * the first refusal is kept, later ones do not move the date.
 */
export async function markAnalyticsReauthRequired(args: {
  projectId: number;
  analyticsSourceId: number;
}): Promise<void> {
  const row = await analyticsSourceRepo.findAuthExpiredNotificationContext(
    args.projectId,
    args.analyticsSourceId,
  );
  if (row?.gaConnectionId) {
    await gaConnectionRepo.markReauthRequired(row.gaConnectionId);
  }
  if (row?.tokenConnectionId) {
    await tokenConnectionRepo.markReauthRequired(row.tokenConnectionId);
  }
}

export async function loadAnalyticsAuthExpiredContext(args: {
  projectId: number;
  analyticsSourceId: number;
}): Promise<AnalyticsAuthExpiredContext | null> {
  const row = await analyticsSourceRepo.findAuthExpiredNotificationContext(
    args.projectId,
    args.analyticsSourceId,
  );
  if (!row) return null;
  return {
    projectCuid: row.projectCuid,
    projectName: row.projectName,
    propertyName: row.propertyName,
    ownerEmail: row.ownerEmail,
    ownerMayConnect: await mayConnectAnalytics(row.ownerId),
    ownerName: row.ownerName,
    ownerLocale: row.ownerLocale as EmailLocale | null,
    mailsEnabled: row.mailsEnabled,
    sourceName: analyticsSource(row.provider).name,
    gaConnectionId: row.gaConnectionId,
    tokenConnectionId: row.tokenConnectionId,
    accountLabel: row.googleAccountEmail ?? row.connectionLabel ?? "",
  };
}
