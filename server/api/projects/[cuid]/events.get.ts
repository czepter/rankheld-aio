import {
  createError,
  createEventStream,
  defineEventHandler,
  getRouterParams,
} from "h3";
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

  const eventStream = createEventStream(event);
  const pubsub = redis.duplicate({
    enableReadyCheck: false,
  });
  const channel = `projects:${project!.id}:events`;

  let isConnected = true;
  const idleTimeout = 5 * 60 * 1000; // 5 minutes
  let timeoutHandle: NodeJS.Timeout | null = null;

  const resetIdleTimer = () => {
    if (timeoutHandle) clearTimeout(timeoutHandle);
    timeoutHandle = setTimeout(() => {
      void eventStream.close();
    }, idleTimeout);
  };

  const sendEvent = (eventData: ProjectEvent) => {
    if (!isConnected) return;

    void eventStream.push({ data: JSON.stringify(eventData) });
    resetIdleTimer();
  };

  const handleClose = async () => {
    if (!isConnected) return;

    isConnected = false;
    if (timeoutHandle) clearTimeout(timeoutHandle);
    pubsub.disconnect();
    // Record SSE disconnection
    await recordSseDisconnect(project!.id);
    logSseEvent("disconnect", project!.id, { userId: session.user!.id });
  };

  eventStream.onClosed(handleClose);

  resetIdleTimer();

  try {
    await pubsub.subscribe(channel, (err) => {
      if (err) {
        console.error(`Failed to subscribe to ${channel}:`, err);
        void eventStream.close();
      }
    });
  } catch (err) {
    pubsub.disconnect();
    console.error(`Failed to subscribe to ${channel}:`, err);
    throw createError({
      statusCode: 503,
      statusMessage: "Event stream unavailable",
    });
  }

  // Record SSE connection
  await recordSseConnection(project!.id);
  logSseEvent("connect", project!.id, { userId: session.user!.id });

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
    void eventStream.close();
  });

  queueMicrotask(() => {
    void eventStream.push({ event: "connected", data: "{}" });
  });

  return eventStream.send();
});
