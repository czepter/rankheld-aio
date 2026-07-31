import { Redis } from "ioredis";

import { sendEmail } from "#server/emails/send";
import {
  loadGscAuthExpiredNotificationContext as loadContextFromService,
  markGscConnectionReauthRequired,
} from "#server/services/gsc/auth-expired-notification";
import type { GscAuthExpiredNotificationContext } from "#server/services/gsc/auth-expired-notification";

export type { GscAuthExpiredNotificationContext } from "#server/services/gsc/auth-expired-notification";

export type GscAuthExpiredNotificationTrigger =
  | "gsc-freshness-probe"
  | "gsc-incremental"
  | "gsc-backfill";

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
  | { status: "skipped"; reason: "missing_context" | "deduped" }
  | { status: "failed"; reason: "context_failed" | "send_failed" };

const DEDUPE_TTL_SECONDS = 60 * 60 * 24 * 30;
let redis: Redis | null = null;

function getRedis() {
  redis ??= new Redis(process.env.REDIS_URL || "redis://localhost:6379");
  return redis;
}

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

function reconnectLink(baseUrl: string, projectCuid: string) {
  const trimmedBase = baseUrl.replace(/\/+$/, "");
  return `${trimmedBase}/project/${encodeURIComponent(projectCuid)}/settings/syncs`;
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
    console.error(
      `[gscAuthExpired] failed to mark reauth required projectId=${args.projectId} propertyId=${args.projectGscPropertyId}:`,
      error,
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
    console.error(
      `[gscAuthExpired] context lookup failed projectId=${args.projectId} propertyId=${args.projectGscPropertyId} trigger=${args.trigger}:`,
      error,
    );
    return { status: "failed", reason: "context_failed" };
  }
  if (!context) {
    console.warn(
      `[gscAuthExpired] skipped notification: missing context projectId=${args.projectId} propertyId=${args.projectGscPropertyId}`,
    );
    return { status: "skipped", reason: "missing_context" };
  }

  const key = notificationKey(args.projectGscPropertyId, context);
  let reserved = false;
  try {
    reserved = await reserveNotification(key, DEDUPE_TTL_SECONDS);
  } catch (error) {
    reserved = true;
    console.error(
      `[gscAuthExpired] dedupe reservation failed; sending anyway key=${key}:`,
      error,
    );
  }

  if (!reserved) return { status: "skipped", reason: "deduped" };

  try {
    await send({
      template: "GscAuthExpired",
      to: context.ownerEmail,
      locale: context.ownerLocale ?? undefined,
      props: {
        name: context.ownerName,
        projectName: context.projectName,
        propertyUrl: context.propertyUrl,
        googleAccountEmail: context.googleAccountEmail,
        link: reconnectLink(baseUrl, context.projectCuid),
      },
    });
  } catch (error) {
    console.error(
      `[gscAuthExpired] email delivery failed projectId=${args.projectId} propertyId=${args.projectGscPropertyId} trigger=${args.trigger}:`,
      error,
    );
    try {
      await releaseNotification(key);
    } catch (releaseError) {
      console.error(
        `[gscAuthExpired] failed to release notification reservation key=${key}:`,
        releaseError,
      );
    }
    return { status: "failed", reason: "send_failed" };
  }

  console.info(
    `[gscAuthExpired] sent reconnect email projectId=${args.projectId} propertyId=${args.projectGscPropertyId} trigger=${args.trigger}`,
  );
  return { status: "sent" };
}
