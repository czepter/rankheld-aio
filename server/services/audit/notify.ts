/** The mail after a scheduled run that found new critical problems. */

import { sendEmail } from "#server/emails/send";
import type { EmailLocale } from "#server/emails/i18n";
import {
  auditCriticalSubject,
  type AuditCriticalProps,
} from "#server/emails/templates/auditCritical";
import * as findingRepo from "#server/repositories/audit-finding.repo";
import type { AuditRunRow } from "#server/repositories/audit-run.repo";
import * as scheduleRepo from "#server/repositories/audit-schedule.repo";
import de from "~~/i18n/locales/de";
import en from "~~/i18n/locales/en";

const CHECKS_LISTED = 5;

const checkTitle = (checkId: string, locale: EmailLocale): string => {
  const checks: Record<string, { title: string }> = (locale === "de" ? de : en)
    .audit.checks;
  return checks[checkId]?.title ?? checkId;
};

/**
 * Mails the project owner about a run its schedule started, when comparing it
 * with the run before shows a critical finding that is new. Called once, by
 * whoever ended the run. `false` when there was nothing to send.
 */
export async function mailNewCritical(run: AuditRunRow): Promise<boolean> {
  // A cancelled or failed run did not look at enough to be news.
  if (run.trigger !== "schedule") return false;
  if (run.status !== "completed" && run.status !== "blocked") return false;
  if (!run.summary?.comparison) return false;

  const context = await scheduleRepo.findNotificationContext(run.projectId);
  if (!context?.notifyOnNewCritical) return false;
  const fresh = (await findingRepo.countByCheck(run.id))
    .filter((row) => row.severity === "critical" && row.isNew === true)
    .sort((a, b) => b.total - a.total || a.checkId.localeCompare(b.checkId));
  if (fresh.length === 0) return false;

  const locale: EmailLocale = context.ownerLocale ?? "en";
  const base = (process.env.BETTER_AUTH_URL ?? "http://localhost:9999").replace(
    /\/+$/,
    "",
  );
  const issues = `${base}/project/${encodeURIComponent(context.projectCuid)}/onpage/audit/${encodeURIComponent(run.cuid)}?tab=issues&severity=critical`;
  const props: AuditCriticalProps = {
    projectName: context.projectName,
    runDate: new Intl.DateTimeFormat(locale === "de" ? "de-DE" : "en-GB", {
      dateStyle: "medium",
      timeZone: "Europe/Berlin",
    }).format(run.createdAt),
    total: fresh.reduce((sum, row) => sum + row.total, 0),
    link: issues,
    checks: fresh.slice(0, CHECKS_LISTED).map((row) => ({
      title: checkTitle(row.checkId, locale),
      count: row.total,
      link: `${issues}&check=${encodeURIComponent(row.checkId)}`,
    })),
  };

  await sendEmail({
    template: "AuditCritical",
    to: context.ownerEmail,
    locale,
    subject: auditCriticalSubject(props, locale),
    props,
  });
  return true;
}
