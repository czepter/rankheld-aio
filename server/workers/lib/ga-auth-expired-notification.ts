import { getRedis } from "#server/infra/redis";
import { componentLogger } from "#server/infra/logger";

import { sendEmail } from "#server/emails/send";
import { projectMailsAllowed } from "#server/services/notifications/mail-switch";
import { emailStrings, fmt, type EmailLocale } from "#server/emails/i18n";
import {
  loadAnalyticsAuthExpiredContext as loadContextFromService,
  markAnalyticsReauthRequired,
  type AnalyticsAuthExpiredContext,
} from "#server/services/analytics/auth-expired-notification";

import { appLink } from "~~/shared/utils/oauth-locale";

const log = componentLogger("gaAuthExpired");

export type GaAuthExpiredNotificationTrigger =
  "ga-backfill" | "ga-incremental" | "ga-report";

export type NotifyGaAuthExpiredArgs = {
  projectId: number;
  analyticsSourceId: number;
  trigger: GaAuthExpiredNotificationTrigger;
};

type NotifyGaAuthExpiredDependencies = {
  baseUrl?: string;
  markReauthRequired?: typeof markAnalyticsReauthRequired;
  loadContext?: (
    args: Pick<NotifyGaAuthExpiredArgs, "projectId" | "analyticsSourceId">,
  ) => Promise<AnalyticsAuthExpiredContext | null>;
  reserveNotification?: (key: string, ttlSeconds: number) => Promise<boolean>;
  releaseNotification?: (key: string) => Promise<void>;
  sendEmail?: typeof sendEmail;
};

export type NotifyGaAuthExpiredResult =
  | { status: "sent" }
  | {
      status: "skipped";
      reason: "missing_context" | "deduped" | "mails_off" | "connect_disabled";
    }
  | { status: "failed"; reason: "context_failed" | "send_failed" };

/** One mail per connection and 30 days. */
export const GA_AUTH_EXPIRED_DEDUPE_TTL_SECONDS = 60 * 60 * 24 * 30;

async function defaultReserveNotification(
  key: string,
  ttlSeconds: number,
): Promise<boolean> {
  const result = await getRedis().set(key, "1", "EX", ttlSeconds, "NX");
  return result === "OK";
}

async function defaultReleaseNotification(key: string): Promise<void> {
  await getRedis().del(key);
}

function reconnectLink(
  baseUrl: string,
  projectCuid: string,
  locale: EmailLocale,
) {
  return appLink(
    baseUrl,
    `/project/${encodeURIComponent(projectCuid)}/settings/analytics`,
    locale,
  );
}

export function gaNotificationKey(gaConnectionId: number) {
  return `ga-auth-expired:${gaConnectionId}`;
}

export function tokenNotificationKey(tokenConnectionId: number) {
  return `analytics-auth-expired:token:${tokenConnectionId}`;
}

/**
 * Marks the connection as needing a reconnect and mails the owner, once per
 * connection and 30 days. The mark is written on every call, before the
 * dedupe check: the app must say what is wrong even when the mail is deduped.
 */
export async function notifyGaAuthExpired(
  args: NotifyGaAuthExpiredArgs,
  dependencies: NotifyGaAuthExpiredDependencies = {},
): Promise<NotifyGaAuthExpiredResult> {
  const loadContext = dependencies.loadContext ?? loadContextFromService;
  const reserveNotification =
    dependencies.reserveNotification ?? defaultReserveNotification;
  const releaseNotification =
    dependencies.releaseNotification ?? defaultReleaseNotification;
  const send = dependencies.sendEmail ?? sendEmail;
  const markReauthRequired =
    dependencies.markReauthRequired ?? markAnalyticsReauthRequired;

  try {
    await markReauthRequired({
      projectId: args.projectId,
      analyticsSourceId: args.analyticsSourceId,
    });
  } catch (error) {
    log.error(
      { err: error, projectId: args.projectId },
      "failed to mark the analytics connection as needing reauthorization",
    );
  }

  const baseUrl =
    dependencies.baseUrl ??
    process.env.BETTER_AUTH_URL ??
    "http://localhost:9999";

  let context: AnalyticsAuthExpiredContext | null;
  try {
    context = await loadContext({
      projectId: args.projectId,
      analyticsSourceId: args.analyticsSourceId,
    });
  } catch (error) {
    log.error({ err: error, trigger: args.trigger }, "context lookup failed");
    return { status: "failed", reason: "context_failed" };
  }
  if (!context) return { status: "skipped", reason: "missing_context" };
  if (!context.ownerMayConnect) {
    return { status: "skipped", reason: "connect_disabled" };
  }
  if (!(await projectMailsAllowed(context))) {
    return { status: "skipped", reason: "mails_off" };
  }

  const isToken = context.tokenConnectionId !== null;
  const key = isToken
    ? tokenNotificationKey(context.tokenConnectionId!)
    : gaNotificationKey(context.gaConnectionId!);
  let reserved: boolean;
  try {
    reserved = await reserveNotification(
      key,
      GA_AUTH_EXPIRED_DEDUPE_TTL_SECONDS,
    );
  } catch (error) {
    reserved = true;
    log.error({ err: error, key }, "dedupe reservation failed; sending anyway");
  }
  if (!reserved) return { status: "skipped", reason: "deduped" };

  const locale: EmailLocale = context.ownerLocale ?? "en";
  try {
    await send({
      template: "GaAuthExpired",
      to: context.ownerEmail,
      locale,
      subject: fmt(emailStrings[locale].gaAuthExpired.subject, {
        source: context.sourceName,
      }),
      props: {
        name: context.ownerName,
        projectName: context.projectName,
        propertyName: context.propertyName,
        sourceName: context.sourceName,
        accountLabel: context.accountLabel,
        tokenBased: isToken,
        link: reconnectLink(baseUrl, context.projectCuid, locale),
      },
    });
  } catch (error) {
    log.error({ err: error, trigger: args.trigger }, "reconnect mail failed");
    try {
      await releaseNotification(key);
    } catch (releaseError) {
      log.error(
        { err: releaseError, key },
        "failed to release the reservation",
      );
    }
    return { status: "failed", reason: "send_failed" };
  }

  log.info(
    { projectId: args.projectId, trigger: args.trigger },
    "sent reconnect mail",
  );
  return { status: "sent" };
}
