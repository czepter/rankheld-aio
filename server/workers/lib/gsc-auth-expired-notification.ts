import { and, eq } from "drizzle-orm";
import { Redis } from "ioredis";

import { db } from "#server/db";
import {
  gscConnections,
  projectGscProperties,
  projects,
  user,
} from "#server/db/schema.postgres";
import { sendEmail } from "#server/emails/send";
import type { EmailLocale } from "#server/emails/i18n";

export type GscAuthExpiredNotificationTrigger =
  | "gsc-freshness-probe"
  | "gsc-incremental"
  | "gsc-backfill";

export type GscAuthExpiredNotificationContext = {
  projectCuid: string;
  projectName: string;
  propertyUrl: string;
  ownerEmail: string;
  ownerName: string;
  ownerLocale: EmailLocale | null;
  gscConnectionId: number;
  googleAccountEmail: string;
  connectionUpdatedAt: Date | string;
};

export type NotifyGscAuthExpiredArgs = {
  projectId: number;
  projectGscPropertyId: number;
  trigger: GscAuthExpiredNotificationTrigger;
};

type NotifyGscAuthExpiredDependencies = {
  baseUrl?: string;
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
}: Pick<NotifyGscAuthExpiredArgs, "projectId" | "projectGscPropertyId">) {
  const rows = await db
    .select({
      projectCuid: projects.cuid,
      projectName: projects.name,
      propertyUrl: projectGscProperties.propertyUrl,
      ownerEmail: user.email,
      ownerName: user.name,
      ownerLocale: user.locale,
      gscConnectionId: gscConnections.id,
      googleAccountEmail: gscConnections.googleAccountEmail,
      connectionUpdatedAt: gscConnections.updatedAt,
    })
    .from(projectGscProperties)
    .innerJoin(projects, eq(projectGscProperties.projectId, projects.id))
    .innerJoin(user, eq(projects.userId, user.id))
    .innerJoin(
      gscConnections,
      eq(projectGscProperties.gscConnectionId, gscConnections.id),
    )
    .where(
      and(
        eq(projectGscProperties.id, projectGscPropertyId),
        eq(projects.id, projectId),
      ),
    )
    .limit(1)
    .execute();

  return rows[0] ?? null;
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
