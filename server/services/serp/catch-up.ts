import { sendEmail } from "#server/emails/send";
import {
  serpCatchUpSubject,
  type SerpCatchUpProps,
} from "#server/emails/templates/serpCatchUp";
import { componentLogger, scrubMessage } from "#server/infra/logger";
import { scrubAccountText } from "#server/infra/scrub-account-data";
import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as serpTaskLogRepo from "#server/repositories/serp-task-log.repo";
import * as userRepo from "#server/repositories/user.repo";
import * as workerTaskEventRepo from "#server/repositories/worker-task-event.repo";
import {
  releaseNotification,
  reserveNotification,
} from "#server/services/events/notification-dedupe";

import { appLink } from "~~/shared/utils/oauth-locale";
import { createSkipCollector } from "./enqueue-spend";
import { enqueueSerpTasks, isDueForScheduledRun } from "./enqueue";

import type { EmailLocale } from "#server/emails/i18n";

const log = componentLogger("serpCatchUp");

/**
 * Same-day catch-up of the daily rank checks (RANKH-161).
 *
 * The daily run posts at 04:00 UTC. When it does not start (worker down, Redis
 * unreachable), fails (DataForSEO unreachable: its queue gives up after two
 * attempts 30 s apart) or posts only part of the due units, those units have no
 * task for the day, and a Google result list cannot be fetched for a past day.
 * This step looks at the database, not at the last job: every hour from 05:30
 * to 20:30 UTC it asks for the units the daily run should have posted today and
 * did not, and posts them through the daily run's own path
 * (`enqueueSerpTasks`), so the same-day claim, the in-flight check, the spend
 * limits and the handling of an unanswered batch all apply unchanged. When
 * nothing is open, it does nothing.
 *
 * The window ends at 20:30 UTC. A result is stored under the day the provider
 * crawled it (`datetime` of the result), and a task waits in the provider's
 * queue for a while before that: a post shortly before midnight could land on
 * the next day, leave today empty and stand in for tomorrow's own measurement.
 * The last attempt leaves three and a half hours. `fillMissingMeasurements`
 * judges a day only at 06:00 UTC of the following day, after the window.
 *
 * Sixteen attempts a day at most, one per hour. After the last one, the units
 * still without a task (those held at a spend limit not counted) are mailed to
 * the admins, once per UTC day.
 */
export const SERP_CATCH_UP_FIRST_HOUR_UTC = 5;
export const SERP_CATCH_UP_LAST_HOUR_UTC = 20;
export const SERP_CATCH_UP_MINUTE = 30;
/** `30 5-20 * * *`: 16 attempts a day. */
export const SERP_CATCH_UP_CRON = `${SERP_CATCH_UP_MINUTE} ${SERP_CATCH_UP_FIRST_HOUR_UTC}-${SERP_CATCH_UP_LAST_HOUR_UTC} * * *`;

/** The queues whose failures the operator mail quotes. */
const FAILURE_TASK_NAMES = [
  "serp-enqueue",
  "serp-catch-up",
  "daily-serp-tracking",
];
const NOTIFY_KEY_TTL_SECONDS = 2 * 24 * 60 * 60;
const ERROR_MAX_LENGTH = 300;

export type SerpCatchUpResult = {
  /** Units without a task for today before the attempt. */
  open: number;
  /** Whether `enqueueSerpTasks` was called. */
  attempted: boolean;
  enqueued: number;
  /** Units the spend limits held back in this attempt: not a failure. */
  spendLimited: number;
  /** Units still without a task afterwards, the spend-limited ones not counted. */
  missing: number;
  /** The error of this attempt, scrubbed; null when it did not fail. */
  error: string | null;
  /** Whether this attempt sent the operator mail. */
  notified: boolean;
};

export type SerpCatchUpDependencies = {
  now?: () => Date;
  enqueue?: typeof enqueueSerpTasks;
  notify?: typeof notifyMissingMeasurements;
};

const utcDay = (date: Date) => date.toISOString().slice(0, 10);

const startOfUtcDay = (date: Date) =>
  new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );

/** Whether `now` is in or past the hour of the last attempt of its UTC day. */
export function isLastCatchUpAttempt(now: Date): boolean {
  return now.getUTCHours() >= SERP_CATCH_UP_LAST_HOUR_UTC;
}

/** Scrubbed of credentials and account data, and shortened. */
export function operatorErrorText(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const scrubbed = scrubAccountText(scrubMessage(raw)).trim();
  return scrubbed.length > ERROR_MAX_LENGTH
    ? `${scrubbed.slice(0, ERROR_MAX_LENGTH - 1)}…`
    : scrubbed;
}

/**
 * The units the daily run should have posted today and that have no task: due
 * by the daily run's own rule (`isDueForScheduledRun`), measurable, and without
 * an open task of an earlier day. A unit posted today, including one whose
 * batch got no answer and may have been billed, carries today's stamp and is
 * not among them.
 */
export async function listUnitsWithoutTaskToday(now: Date): Promise<number[]> {
  const due = (await serpKeywordRepo.findAllMeasurable())
    .filter((row) => isDueForScheduledRun(row, now))
    .map((row) => row.id);
  if (due.length === 0) return [];
  const inFlight = new Set(
    (await serpTaskLogRepo.findOpenSerpKeywordIds(due)).map(
      (task) => task.serpKeywordId,
    ),
  );
  return due.filter((id) => !inFlight.has(id));
}

/** One catch-up attempt. Never throws: the next hour is its retry. */
export async function runSerpCatchUp(
  dependencies: SerpCatchUpDependencies = {},
): Promise<SerpCatchUpResult> {
  const now = dependencies.now ?? (() => new Date());
  const enqueue = dependencies.enqueue ?? enqueueSerpTasks;
  const notify = dependencies.notify ?? notifyMissingMeasurements;

  const startedAt = now();
  const open = await listUnitsWithoutTaskToday(startedAt);
  const result: SerpCatchUpResult = {
    open: open.length,
    attempted: false,
    enqueued: 0,
    spendLimited: 0,
    missing: 0,
    error: null,
    notified: false,
  };
  if (open.length === 0) return result;

  result.attempted = true;
  // Owned here so the units held at a limit are known even when the run fails
  // after planning some of its batches.
  const skips = createSkipCollector();
  try {
    const outcome = await enqueue(undefined, { skips, followUps: false });
    result.enqueued = outcome.enqueued;
  } catch (error) {
    result.error = operatorErrorText(error);
    log.warn({ err: error, open: open.length }, "catch-up attempt failed");
  }

  const spendLimited = new Set(skips.skippedUnitIds);
  const remaining = await listUnitsWithoutTaskToday(now());
  result.spendLimited = remaining.filter((id) => spendLimited.has(id)).length;
  result.missing = remaining.length - result.spendLimited;

  log.info(
    {
      open: result.open,
      enqueued: result.enqueued,
      spendLimited: result.spendLimited,
      missing: result.missing,
    },
    "catch-up attempt finished",
  );

  if (result.missing > 0 && isLastCatchUpAttempt(startedAt)) {
    result.notified = await notify({
      date: utcDay(startedAt),
      missing: result.missing,
      lastError:
        result.error ?? (await lastErrorOfDay(startOfUtcDay(startedAt))),
    });
  }
  return result;
}

async function lastErrorOfDay(since: Date): Promise<string | null> {
  try {
    const failure = await workerTaskEventRepo.findLatestFailureSince(
      FAILURE_TASK_NAMES,
      since,
    );
    return failure ? operatorErrorText(failure.errorMessage) : null;
  } catch (error) {
    log.warn({ err: error }, "last error of the day not readable");
    return null;
  }
}

/**
 * Mails every admin that due rank checks of `date` got no task, at most once
 * per UTC day: reserve-then-send like the spend mails. A Redis outage sends
 * rather than stays silent. Returns whether this call sent it.
 */
export async function notifyMissingMeasurements(input: {
  date: string;
  missing: number;
  lastError: string | null;
}): Promise<boolean> {
  const key = `serp:catch-up:notify:${input.date}`;
  let reserved: boolean;
  try {
    reserved = await reserveNotification(key, NOTIFY_KEY_TTL_SECONDS);
  } catch (error) {
    log.warn(
      { err: error },
      "catch-up notification dedupe unavailable; sending",
    );
    reserved = true;
  }
  if (!reserved) return false;

  try {
    const delivered = await sendToAdmins(input);
    // Nobody got it: a later attempt of the day may try again.
    if (!delivered) await releaseNotification(key).catch(() => {});
    return delivered;
  } catch (error) {
    log.error({ err: error }, "catch-up mail failed");
    await releaseNotification(key).catch(() => {});
    return false;
  }
}

async function sendToAdmins(input: {
  date: string;
  missing: number;
  lastError: string | null;
}): Promise<boolean> {
  const admins = await userRepo.listAdminRecipients();
  if (admins.length === 0) {
    log.error(
      { date: input.date, missing: input.missing },
      "measurements missing after the last catch-up attempt and no admin to mail",
    );
    return true;
  }
  const baseUrl = process.env.BETTER_AUTH_URL ?? "http://localhost:9999";
  const lastAttempt = `${String(SERP_CATCH_UP_LAST_HOUR_UTC).padStart(2, "0")}:${String(SERP_CATCH_UP_MINUTE).padStart(2, "0")}`;
  let delivered = false;
  for (const admin of admins) {
    const locale: EmailLocale = admin.locale ?? "en";
    const props: SerpCatchUpProps = {
      missing: input.missing,
      date: input.date,
      lastAttempt,
      lastError: input.lastError,
      link: appLink(baseUrl, "/admin/dataforseo", locale),
    };
    try {
      await sendEmail({
        template: "SerpCatchUp",
        to: admin.email,
        locale,
        subject: serpCatchUpSubject(props, locale),
        props,
      });
      delivered = true;
    } catch (error) {
      // One address failing must not make the others receive the mail again.
      log.error({ err: error }, "catch-up mail to one admin failed");
    }
  }
  return delivered;
}
