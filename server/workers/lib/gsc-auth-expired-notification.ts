import { getRedis } from "#server/infra/redis";
import { componentLogger } from "#server/infra/logger";

import { sendEmail } from "#server/emails/send";
import type { EmailLocale } from "#server/emails/i18n";
import { projectMailsAllowed } from "#server/services/notifications/mail-switch";
import {
  loadGscAuthExpiredNotificationContext as loadContextFromService,
  markGscConnectionReauthRequired,
} from "#server/services/gsc/auth-expired-notification";
import type { GscAuthExpiredNotificationContext } from "#server/services/gsc/auth-expired-notification";

import { appLink } from "~~/shared/utils/oauth-locale";

const log = componentLogger("gscAuthExpired");

export type { GscAuthExpiredNotificationContext } from "#server/services/gsc/auth-expired-notification";

export type GscAuthExpiredNotificationTrigger =
  | "gsc-freshness-probe"
  | "gsc-incremental"
  | "gsc-backfill"
  | "gsc-site-health"
  | "gsc-url-inspection";

export type NotifyGscAuthExpiredArgs = {
  projectId: number;
  projectGscPropertyId: number;
  trigger: GscAuthExpiredNotificationTrigger;
};

type NotifyGscAuthExpiredDependencies = {
  baseUrl?: string;
  markReauthRequired?: typeof markGscConnectionReauthRequired;
  loadContext?: (
    args: Pick<NotifyGscAuthExpiredArgs, "projectId" | "projectGscPropertyId">,
  ) => Promise<GscAuthExpiredNotificationContext | null>;
  reserveNotification?: (key: string, ttlSeconds: number) => Promise<boolean>;
  releaseNotification?: (key: string) => Promise<void>;
  sendEmail?: typeof sendEmail;
};

export type NotifyGscAuthExpiredResult =
  | { status: "sent" }
  | { status: "skipped"; reason: "missing_context" | "deduped" | "mails_off" }
  | { status: "failed"; reason: "context_failed" | "send_failed" };

const DEDUPE_TTL_SECONDS = 60 * 60 * 24 * 30;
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

function normalizeConnectionVersion(value: Date | string) {
  if (value instanceof Date) return value.toISOString();

  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toISOString();
}

function reconnectLink(
  baseUrl: string,
  projectCuid: string,
  locale: EmailLocale,
) {
  return appLink(
    baseUrl,
    `/project/${encodeURIComponent(projectCuid)}/settings/search-console`,
    locale,
  );
}

function notificationKey(
  projectGscPropertyId: number,
  context: GscAuthExpiredNotificationContext,
) {
  return [
    "gsc-auth-expired",
    projectGscPropertyId,
    context.gscConnectionId,
    normalizeConnectionVersion(context.connectionUpdatedAt),
  ].join(":");
}

export async function loadGscAuthExpiredNotificationContext({
  projectId,
  projectGscPropertyId,
}: Pick<
  NotifyGscAuthExpiredArgs,
  "projectId" | "projectGscPropertyId"
>): Promise<GscAuthExpiredNotificationContext | null> {
  return loadContextFromService({ projectId, projectGscPropertyId });
}

export async function notifyGscAuthExpired(
  args: NotifyGscAuthExpiredArgs,
  dependencies: NotifyGscAuthExpiredDependencies = {},
): Promise<NotifyGscAuthExpiredResult> {
  const loadContext =
    dependencies.loadContext ?? loadGscAuthExpiredNotificationContext;
  const reserveNotification =
    dependencies.reserveNotification ?? defaultReserveNotification;
  const releaseNotification =
    dependencies.releaseNotification ?? defaultReleaseNotification;
  const send = dependencies.sendEmail ?? sendEmail;
  const markReauthRequired =
    dependencies.markReauthRequired ?? markGscConnectionReauthRequired;

  // Persist the state BEFORE the dedupe check and before the mail. The dedupe
  // exists so a user is emailed once a month, not once per failed job — but
  // the settings page must reflect reality on every occurrence, and a mail
  // that was deduped or failed to send must still leave the app able to say
  // what is wrong. Best-effort: this must not stop the notification.
  try {
    await markReauthRequired({
      projectId: args.projectId,
      projectGscPropertyId: args.projectGscPropertyId,
    });
  } catch (error) {
    log.error(
      {
        err: error,
        projectId: args.projectId,
        projectGscPropertyId: args.projectGscPropertyId,
      },
      "failed to mark the property as needing reauthorization",
    );
  }
  const baseUrl =
    dependencies.baseUrl ??
    process.env.BETTER_AUTH_URL ??
    "http://localhost:9999";

  let context: GscAuthExpiredNotificationContext | null;
  try {
    context = await loadContext({
      projectId: args.projectId,
      projectGscPropertyId: args.projectGscPropertyId,
    });
  } catch (error) {
    log.error(
      {
        err: error,
        projectId: args.projectId,
        projectGscPropertyId: args.projectGscPropertyId,
        trigger: args.trigger,
      },
      "notification context lookup failed",
    );
    return { status: "failed", reason: "context_failed" };
  }
  if (!context) {
    log.warn(
      {
        projectId: args.projectId,
        projectGscPropertyId: args.projectGscPropertyId,
      },
      "skipped notification: no context",
    );
    return { status: "skipped", reason: "missing_context" };
  }
  if (!(await projectMailsAllowed(context))) {
    return { status: "skipped", reason: "mails_off" };
  }

  const key = notificationKey(args.projectGscPropertyId, context);
  let reserved: boolean;
  try {
    reserved = await reserveNotification(key, DEDUPE_TTL_SECONDS);
  } catch (error) {
    reserved = true;
    log.error(
      { err: error, key },
      "dedupe reservation failed; sending the notification anyway",
    );
  }

  if (!reserved) return { status: "skipped", reason: "deduped" };

  const locale: EmailLocale = context.ownerLocale ?? "en";
  try {
    await send({
      template: "GscAuthExpired",
      to: context.ownerEmail,
      locale,
      props: {
        name: context.ownerName,
        projectName: context.projectName,
        propertyUrl: context.propertyUrl,
        googleAccountEmail: context.googleAccountEmail,
        link: reconnectLink(baseUrl, context.projectCuid, locale),
      },
    });
  } catch (error) {
    log.error(
      {
        err: error,
        projectId: args.projectId,
        projectGscPropertyId: args.projectGscPropertyId,
        trigger: args.trigger,
      },
      "reconnect email delivery failed",
    );
    try {
      await releaseNotification(key);
    } catch (releaseError) {
      log.error(
        { err: releaseError, key },
        "failed to release the notification reservation",
      );
    }
    return { status: "failed", reason: "send_failed" };
  }

  log.info(
    {
      projectId: args.projectId,
      projectGscPropertyId: args.projectGscPropertyId,
      trigger: args.trigger,
    },
    "sent reconnect email",
  );
  return { status: "sent" };
}
