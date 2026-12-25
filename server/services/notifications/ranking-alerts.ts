import { componentLogger } from "#server/infra/logger";
import { sendEmail } from "#server/emails/send";
import { projectMailsAllowed } from "#server/services/notifications/mail-switch";
import type { EmailLocale } from "#server/emails/i18n";
import {
  rankingAlertSubject,
  type RankingAlertProps,
} from "#server/emails/templates/rankingAlert";
import * as projectRepo from "#server/repositories/project.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { projectDomain } from "#server/services/serp/constants";
import { withDbRetry } from "#server/utils/db-retry";
import { appLink } from "~~/shared/utils/oauth-locale";
import { loadAlertCandidates } from "./alert-candidates";
import {
  ALERT_POSITION_THRESHOLD,
  detectProjectAlerts,
  type EvaluatedKeyword,
} from "./alert-rules";
import { releaseNotification, reserveNotification } from "./dedupe";

const log = componentLogger("rankingAlerts");

/** Just under a day: the key must expire before the next nightly run reserves it. */
const DEDUPE_TTL_SECONDS = 60 * 60 * 20;

function keywordsLink(
  baseUrl: string,
  projectCuid: string,
  locale: EmailLocale,
) {
  return appLink(
    baseUrl,
    `/project/${encodeURIComponent(projectCuid)}/serp-tracking`,
    locale,
  );
}

function formatTimestamp(date: Date, locale: EmailLocale): string {
  return new Intl.DateTimeFormat(locale === "de" ? "de-DE" : "en-GB", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(date);
}

export type RankingAlertRunResult =
  | { status: "sent"; alerts: number }
  | { status: "skipped"; reason: "no_alerts" | "deduped" | "mails_off" }
  | { status: "failed"; reason: "send_failed" };

export type RunRankingAlertsDeps = {
  baseUrl?: string;
  now?: () => Date;
  loadCandidates?: typeof loadAlertCandidates;
  advance?: typeof trackedKeywordRepo.advanceAlertEvaluatedThrough;
  reserve?: typeof reserveNotification;
  release?: typeof releaseNotification;
  send?: typeof sendEmail;
};

type MarkerEntry = { id: number; date: string };

/**
 * Detect and mail one project's alerts.
 *
 * The dedupe key is per project and per day, which is also the "at most one
 * alert mail per project per day" rule: the job runs once a night, and a
 * BullMQ retry of a job that already mailed half the projects must not mail
 * them again.
 *
 * Which measurement may raise an alert is the marker's job
 * (`tracked_keywords.alert_evaluated_through`, see alert-freshness.ts).
 * Delivery is at least once: the markers of evaluated trackings only move
 * when there was nothing to mail or the mail went out. A deduped day (the
 * project already had its mail) or a failed send leaves them, so the next
 * run reports the same measurements. Silent takeovers always move. A crash
 * between a successful send and the marker write mails the same alerts again
 * on the next day (the Redis key blocks the same day); that duplicate is
 * accepted, a lost alert is not.
 */
export async function runRankingAlertsForProject(
  context: projectRepo.ProjectNotificationContextRow,
  deps: RunRankingAlertsDeps = {},
): Promise<RankingAlertRunResult> {
  const now = deps.now ?? (() => new Date());
  const loadCandidates = deps.loadCandidates ?? loadAlertCandidates;
  const advanceMarkers =
    deps.advance ?? trackedKeywordRepo.advanceAlertEvaluatedThrough;
  const reserve = deps.reserve ?? reserveNotification;
  const release = deps.release ?? releaseNotification;
  const send = deps.send ?? sendEmail;
  const baseUrl =
    deps.baseUrl ?? process.env.BETTER_AUTH_URL ?? "http://localhost:9999";

  const at = now();
  const candidates = await withDbRetry(() =>
    loadCandidates(context.projectId, projectDomain(context.rootUrl), at),
  );

  const silent: MarkerEntry[] = [];
  const evaluated: MarkerEntry[] = [];
  const keywords: EvaluatedKeyword[] = [];
  for (const { trackedKeywordId: id, decision, dto, history } of candidates) {
    if (decision.kind === "silent") {
      silent.push({ id, date: decision.through });
    } else if (decision.kind === "evaluate") {
      evaluated.push({ id, date: decision.through });
      keywords.push({
        keyword: dto,
        measuredOn: decision.current.date,
        history,
      });
    }
  }
  const advance = (entries: MarkerEntry[]) =>
    entries.length === 0
      ? Promise.resolve()
      : withDbRetry(() => advanceMarkers(entries));

  const alerts = detectProjectAlerts(keywords);
  if (alerts.length === 0) {
    await advance([...silent, ...evaluated]);
    return { status: "skipped", reason: "no_alerts" };
  }
  // Switched off by the owner: the alerts are not news any more once the mail
  // is switched on again, so the markers move as if they had been mailed.
  if (!(await projectMailsAllowed(context))) {
    await advance([...silent, ...evaluated]);
    return { status: "skipped", reason: "mails_off" };
  }

  const key = `ranking-alert:${context.projectId}:${at.toISOString().slice(0, 10)}`;
  let reserved: boolean;
  try {
    reserved = await reserve(key, DEDUPE_TTL_SECONDS);
  } catch (error) {
    reserved = true;
    log.error({ err: error, key }, "dedupe reservation failed; sending anyway");
  }
  if (!reserved) {
    await advance(silent);
    return { status: "skipped", reason: "deduped" };
  }

  const locale: EmailLocale = context.ownerLocale ?? "en";
  const props: RankingAlertProps = {
    projectName: context.projectName,
    timestamp: formatTimestamp(at, locale),
    link: keywordsLink(baseUrl, context.projectCuid, locale),
    threshold: ALERT_POSITION_THRESHOLD,
    alerts,
  };

  try {
    await send({
      template: "RankingAlert",
      to: context.ownerEmail,
      locale,
      subject: rankingAlertSubject(props, locale),
      props,
    });
  } catch (error) {
    log.error(
      { err: error, projectId: context.projectId },
      "ranking alert email failed",
    );
    try {
      await release(key);
    } catch (releaseError) {
      log.error({ err: releaseError, key }, "failed to release reservation");
    }
    await advance(silent);
    return { status: "failed", reason: "send_failed" };
  }

  log.info(
    { projectId: context.projectId, alerts: alerts.length },
    "sent ranking alert email",
  );
  try {
    await advance([...silent, ...evaluated]);
  } catch (error) {
    // The mail is out; failing the project here would only hide that. The
    // markers stay behind, so tomorrow's run mails these alerts once more.
    log.error(
      { err: error, projectId: context.projectId },
      "ranking alert sent but markers not advanced; expect one duplicate",
    );
  }
  return { status: "sent", alerts: alerts.length };
}

export type RankingAlertsFanoutSummary = {
  projects: number;
  sent: number;
  skipped: number;
  failed: number;
};

/**
 * One job for every project rather than one job each: the work per project is
 * a handful of indexed reads and at most one SMTP send, and the per-project
 * dedupe key already makes a retry safe, so a single job keeps the nightly
 * run to one auditable row.
 */
export async function runRankingAlerts(
  deps: RunRankingAlertsDeps = {},
): Promise<RankingAlertsFanoutSummary> {
  const contexts = await withDbRetry(() =>
    projectRepo.listNotificationContexts(),
  );
  const summary: RankingAlertsFanoutSummary = {
    projects: contexts.length,
    sent: 0,
    skipped: 0,
    failed: 0,
  };

  for (const context of contexts) {
    try {
      const result = await runRankingAlertsForProject(context, deps);
      if (result.status === "sent") summary.sent += 1;
      else if (result.status === "skipped") summary.skipped += 1;
      else summary.failed += 1;
    } catch (error) {
      // One project's broken data must not cost every later project its mail.
      summary.failed += 1;
      log.error(
        { err: error, projectId: context.projectId },
        "ranking alert run failed for project",
      );
    }
  }

  return summary;
}

export {
  ALERT_MAX_POSITION,
  ALERT_POSITION_THRESHOLD,
  MAX_ALERTS_PER_EMAIL,
  detectKeywordAlerts,
  detectProjectAlerts,
} from "./alert-rules";
