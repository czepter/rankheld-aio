import { defineEventHandler, getRouterParams, setHeader } from "h3";
import { db } from "#server/db";
import { projects } from "#server/db/schema.postgres";
import { eq, and } from "drizzle-orm";
import { auth } from "#server/utils/auth";
import { Redis } from "ioredis";
import type { ProjectEvent } from "#shared/types/events";
import {
  recordSseConnection,
  recordSseDisconnect,
  logSseEvent,
} from "#server/utils/metrics";

const redis = new Redis(process.env.REDIS_URL || "redis://localhost:6379", {
  maxRetriesPerRequest: null,
});

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({
    headers: event.headers,
  });

  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const { cuid } = getRouterParams(event);

  const projectRows = await db
    .select()
    .from(projects)
    .where(
      and(
        eq(projects.cuid, cuid as string),
        eq(projects.userId, session.user!.id),
      ),
    )
    .limit(1)
    .execute();

  if (projectRows.length === 0) {
    throw createError({ statusCode: 404 });
  }

  const project = projectRows[0];

  setHeader(event, "Content-Type", "text/event-stream");
  setHeader(event, "Cache-Control", "no-cache");
  setHeader(event, "Connection", "keep-alive");
  setHeader(event, "X-Accel-Buffering", "no");

  const pubsub = redis.duplicate();
  const channel = `projects:${project!.id}:events`;

  // Record SSE connection
  await recordSseConnection(project!.id);
  logSseEvent("connect", project!.id, { userId: session.user!.id });

  let isConnected = true;
  const idleTimeout = 5 * 60 * 1000; // 5 minutes
  let timeoutHandle: NodeJS.Timeout | null = null;

  const resetIdleTimer = () => {
    if (timeoutHandle) clearTimeout(timeoutHandle);
    timeoutHandle = setTimeout(() => {
      isConnected = false;
      pubsub.disconnect();
    }, idleTimeout);
  };

  const sendEvent = (eventData: ProjectEvent) => {
    if (!isConnected) return;

    try {
      event.node.res.write(`data: ${JSON.stringify(eventData)}\n\n`);
      resetIdleTimer();
    } catch {
      isConnected = false;
      pubsub.disconnect();
    }
  };

  const handleClose = async () => {
    isConnected = false;
    if (timeoutHandle) clearTimeout(timeoutHandle);
    pubsub.disconnect();
    // Record SSE disconnection
    await recordSseDisconnect(project!.id);
    logSseEvent("disconnect", project!.id, { userId: session.user!.id });
  };

  event.node.res.on("close", handleClose);
  event.node.res.on("error", handleClose);

  resetIdleTimer();

  await pubsub.subscribe(channel, (err) => {
    if (err) {
      console.error(`Failed to subscribe to ${channel}:`, err);
    }
  });

  pubsub.on("message", (subscribedChannel, message) => {
    if (subscribedChannel === channel && isConnected) {
      try {
        const eventData = JSON.parse(message) as ProjectEvent;
        sendEvent(eventData);
      } catch (err) {
        console.error(`Failed to parse event message:`, err);
      }
    }
  });

  pubsub.on("error", (err) => {
    console.error(`Redis pub/sub error on ${channel}:`, err);
    handleClose();
  });

  return { success: true, endpoint_created: true, redis_pubsub: true };
});
