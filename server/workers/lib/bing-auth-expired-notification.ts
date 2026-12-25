import { getRedis } from "#server/infra/redis";
import { componentLogger } from "#server/infra/logger";

import { sendEmail } from "#server/emails/send";
import { projectMailsAllowed } from "#server/services/notifications/mail-switch";
import { emailStrings, type EmailLocale } from "#server/emails/i18n";
import {
  loadBingAuthExpiredContext as loadContextFromService,
  markBingSiteReauthRequired,
  type BingAuthExpiredContext,
} from "#server/services/bing/auth-expired-notification";

import { appLink } from "~~/shared/utils/oauth-locale";

const log = componentLogger("bingAuthExpired");

export type BingAuthExpiredNotificationTrigger =
  "scheduled" | "connect" | "manual";

export type NotifyBingAuthExpiredArgs = {
  projectId: number;
  siteId: number;
  trigger: BingAuthExpiredNotificationTrigger;
};

type NotifyBingAuthExpiredDependencies = {
  baseUrl?: string;
  markReauthRequired?: typeof markBingSiteReauthRequired;
  loadContext?: (
    args: Pick<NotifyBingAuthExpiredArgs, "projectId" | "siteId">,
  ) => Promise<BingAuthExpiredContext | null>;
  reserveNotification?: (key: string, ttlSeconds: number) => Promise<boolean>;
  releaseNotification?: (key: string) => Promise<void>;
  sendEmail?: typeof sendEmail;
};

export type NotifyBingAuthExpiredResult =
  | { status: "sent" }
  | { status: "skipped"; reason: "missing_context" | "deduped" | "mails_off" }
  | { status: "failed"; reason: "context_failed" | "send_failed" };

/** One mail per connection state and 30 days. */
export const BING_AUTH_EXPIRED_DEDUPE_TTL_SECONDS = 60 * 60 * 24 * 30;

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
    `/project/${encodeURIComponent(projectCuid)}/settings/search-console?source=bing`,
    locale,
  );
}

/**
 * The key changes with the connection's last update, so a reconnect that
 * expires again later gets a new mail and a repeated failure of the same
 * connection does not.
 */
export function bingNotificationKey(context: {
  siteId: number;
  bingConnectionId: number;
  connectionUpdatedAt: Date;
}) {
  return `bing-auth-expired:${context.siteId}:${context.bingConnectionId}:${context.connectionUpdatedAt.toISOString()}`;
}

/**
 * Marks the connection as needing a reconnect and mails the owner, once per
 * connection state and 30 days. The mark is written on every call, before the
 * dedupe check: the app must say what is wrong even when the mail is deduped.
 */
export async function notifyBingAuthExpired(
  args: NotifyBingAuthExpiredArgs,
  dependencies: NotifyBingAuthExpiredDependencies = {},
): Promise<NotifyBingAuthExpiredResult> {
  const loadContext = dependencies.loadContext ?? loadContextFromService;
  const reserveNotification =
    dependencies.reserveNotification ?? defaultReserveNotification;
  const releaseNotification =
    dependencies.releaseNotification ?? defaultReleaseNotification;
  const send = dependencies.sendEmail ?? sendEmail;
  const markReauthRequired =
    dependencies.markReauthRequired ?? markBingSiteReauthRequired;

  try {
    await markReauthRequired({
      projectId: args.projectId,
      siteId: args.siteId,
    });
  } catch (error) {
    log.error(
      { err: error, projectId: args.projectId },
      "failed to mark the Bing connection as needing reauthorization",
    );
  }

  const baseUrl =
    dependencies.baseUrl ??
    process.env.BETTER_AUTH_URL ??
    "http://localhost:9999";

  let context: BingAuthExpiredContext | null;
  try {
    context = await loadContext({
      projectId: args.projectId,
      siteId: args.siteId,
    });
  } catch (error) {
    log.error({ err: error, trigger: args.trigger }, "context lookup failed");
    return { status: "failed", reason: "context_failed" };
  }
  if (!context) return { status: "skipped", reason: "missing_context" };
  if (!(await projectMailsAllowed(context))) {
    return { status: "skipped", reason: "mails_off" };
  }

  const key = bingNotificationKey({
    siteId: args.siteId,
    bingConnectionId: context.bingConnectionId,
    connectionUpdatedAt: context.connectionUpdatedAt,
  });
  let reserved: boolean;
  try {
    reserved = await reserveNotification(
      key,
      BING_AUTH_EXPIRED_DEDUPE_TTL_SECONDS,
    );
  } catch (error) {
    reserved = true;
    log.error({ err: error, key }, "dedupe reservation failed; sending anyway");
  }
  if (!reserved) return { status: "skipped", reason: "deduped" };

  const locale: EmailLocale = context.ownerLocale ?? "en";
  try {
    await send({
      template: "BingAuthExpired",
      to: context.ownerEmail,
      locale,
      subject: emailStrings[locale].bingAuthExpired.subject,
      props: {
        name: context.ownerName,
        projectName: context.projectName,
        siteUrl: context.siteUrl,
        accountEmail: context.accountEmail,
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
