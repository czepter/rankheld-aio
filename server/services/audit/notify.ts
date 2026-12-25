/**
 * The mail after a scheduled run that made something worse. A project that
 * asked for every worsening gets one list of the checks that got worse; one
 * that only asked for new critical problems gets those.
 */

import { sendEmail } from "#server/emails/send";
import { projectMailsAllowed } from "#server/services/notifications/mail-switch";
import type { EmailLocale } from "#server/emails/i18n";
import {
  auditCriticalSubject,
  type AuditCriticalProps,
} from "#server/emails/templates/auditCritical";
import {
  auditWorsenedSubject,
  type AuditWorsenedProps,
} from "#server/emails/templates/auditWorsened";
import * as findingRepo from "#server/repositories/audit-finding.repo";
import type { AuditRunRow } from "#server/repositories/audit-run.repo";
import * as scheduleRepo from "#server/repositories/audit-schedule.repo";
import { appLink } from "~~/shared/utils/oauth-locale";
import de from "~~/i18n/locales/de";
import en from "~~/i18n/locales/en";

import { worsenedInRun, type Worsened } from "./states";

const CHECKS_LISTED = 5;
const WORSENED_LISTED = 10;

const checkTitle = (checkId: string, locale: EmailLocale): string => {
  const checks: Record<string, { title: string }> = (locale === "de" ? de : en)
    .audit.checks;
  return checks[checkId]?.title ?? checkId;
};

type Context = NonNullable<
  Awaited<ReturnType<typeof scheduleRepo.findNotificationContext>>
>;

/**
 * Mails the project owner about a run its schedule started. Called once, by
 * whoever ended the run. `false` when there was nothing to send.
 */
export async function mailAuditChanges(run: AuditRunRow): Promise<boolean> {
  // A cancelled or failed run did not look at enough to be news.
  if (run.trigger !== "schedule") return false;
  if (run.status !== "completed" && run.status !== "blocked") return false;

  const context = await scheduleRepo.findNotificationContext(run.projectId);
  if (!context) return false;
  if (!(await projectMailsAllowed(context))) return false;
  if (context.notifyOnWorsening) {
    const worsened = await worsenedInRun(run);
    // Until states were recorded there is nothing to compare with; the
    // critical mail below still works from the findings.
    if (worsened.length > 0) return mailWorsened(run, context, worsened);
  }
  return context.notifyOnNewCritical ? mailNewCritical(run, context) : false;
}

function frame(run: AuditRunRow, context: Context) {
  const locale: EmailLocale = context.ownerLocale ?? "en";
  return {
    locale,
    issues: appLink(
      process.env.BETTER_AUTH_URL ?? "http://localhost:9999",
      `/project/${encodeURIComponent(context.projectCuid)}/onpage/audit/${encodeURIComponent(run.cuid)}?tab=issues`,
      locale,
    ),
    runDate: new Intl.DateTimeFormat(locale === "de" ? "de-DE" : "en-GB", {
      dateStyle: "medium",
      timeZone: "Europe/Berlin",
    }).format(run.createdAt),
  };
}

async function mailWorsened(
  run: AuditRunRow,
  context: Context,
  worsened: Worsened[],
): Promise<boolean> {
  const { locale, issues, runDate } = frame(run, context);

  const byCheck = new Map<string, { critical: boolean; count: number }>();
  for (const { checkId, state } of worsened) {
    const entry = byCheck.get(checkId) ?? { critical: false, count: 0 };
    entry.critical ||= state === "red";
    entry.count += 1;
    byCheck.set(checkId, entry);
  }
  const listed = [...byCheck.entries()].sort(
    ([a, first], [b, second]) =>
      Number(second.critical) - Number(first.critical) ||
      second.count - first.count ||
      a.localeCompare(b),
  );

  const props: AuditWorsenedProps = {
    projectName: context.projectName,
    runDate,
    total: listed.length,
    link: issues,
    checks: listed.slice(0, WORSENED_LISTED).map(([checkId, entry]) => ({
      title: checkTitle(checkId, locale),
      ...entry,
      link: `${issues}&check=${encodeURIComponent(checkId)}`,
    })),
  };

  await sendEmail({
    template: "AuditWorsened",
    to: context.ownerEmail,
    locale,
    subject: auditWorsenedSubject(props, locale),
    props,
  });
  return true;
}

async function mailNewCritical(
  run: AuditRunRow,
  context: Context,
): Promise<boolean> {
  // Whether there was an earlier run to be new against. A blocked run is not
  // compared, but its findings are still marked new against that run.
  if (!run.summary?.comparison && !run.summary?.skippedComparison) {
    return false;
  }
  const fresh = (await findingRepo.countByCheck(run.id))
    .filter((row) => row.severity === "critical" && row.isNew === true)
    .sort((a, b) => b.total - a.total || a.checkId.localeCompare(b.checkId));
  if (fresh.length === 0) return false;

  const frameOf = frame(run, context);
  const { locale, runDate } = frameOf;
  const issues = `${frameOf.issues}&severity=critical`;
  const props: AuditCriticalProps = {
    projectName: context.projectName,
    runDate,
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
