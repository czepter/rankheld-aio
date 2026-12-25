/** The mail about a watched domain that lost ground or gained spam. */
import { sendEmail } from "#server/emails/send";
import { projectMailsAllowed } from "#server/services/notifications/mail-switch";
import type { EmailLocale } from "#server/emails/i18n";
import {
  domainAlertSubject,
  type DomainAlertProps,
} from "#server/emails/templates/domainAlert";
import * as domainWatchRepo from "#server/repositories/domain-watch.repo";
import { appLink } from "~~/shared/utils/oauth-locale";
import type { DomainAlert } from "~~/shared/types/domain-metrics";

export async function mailDomainAlerts(
  projectId: number,
  domain: string,
  alerts: DomainAlert[],
  now: Date,
): Promise<boolean> {
  const context = await domainWatchRepo.findNotificationContext(projectId);
  if (!context) return false;
  if (!(await projectMailsAllowed(context))) return false;

  const locale: EmailLocale = context.ownerLocale ?? "en";
  const props: DomainAlertProps = {
    projectName: context.projectName,
    domain,
    date: new Intl.DateTimeFormat(locale === "de" ? "de-DE" : "en-GB", {
      dateStyle: "medium",
      timeZone: "Europe/Berlin",
    }).format(now),
    link: appLink(
      process.env.BETTER_AUTH_URL ?? "http://localhost:9999",
      `/project/${encodeURIComponent(context.projectCuid)}`,
      locale,
    ),
    alerts,
  };

  await sendEmail({
    template: "DomainAlert",
    to: context.ownerEmail,
    locale,
    subject: domainAlertSubject(props, locale),
    props,
  });
  return true;
}
