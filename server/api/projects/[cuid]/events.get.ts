import {
  createError,
  createEventStream,
  defineEventHandler,
  getRouterParams,
} from "h3";
import { auth } from "#server/utils/auth";
import { getRedis } from "#server/infra/redis";
import type { ProjectEvent } from "#shared/types/events";
import {
  recordSseConnection,
  recordSseDisconnect,
  logSseEvent,
} from "#server/utils/metrics";
import { MEMBERSHIP_REVOKED } from "#server/services/events/project-events";
import { findProjectAccessOrNull } from "#server/services/projects/access";
import { componentLogger } from "#server/infra/logger";

const log = componentLogger("projectEventStream");

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({
    headers: event.headers,
  });

  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const { cuid } = getRouterParams(event);

  const project = await findProjectAccessOrNull(
    session.user.id,
    cuid as string,
    "project.read",
  );

  if (!project) {
    throw createError({ statusCode: 404 });
  }

  const eventStream = createEventStream(event);
  const pubsub = getRedis().duplicate({
    enableReadyCheck: false,
  });
  const channel = `projects:${project.id}:events`;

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
    await recordSseDisconnect(project.id);
    logSseEvent("disconnect", project.id, { userId: session.user!.id });
  };

  eventStream.onClosed(handleClose);

  resetIdleTimer();

  try {
    await pubsub.subscribe(channel, (err) => {
      if (err) {
        log.error(
          { err, channel },
          "failed to subscribe to the project channel",
        );
        void eventStream.close();
      }
    });
  } catch (err) {
    pubsub.disconnect();
    log.error({ err, channel }, "failed to subscribe to the project channel");
    throw createError({
      statusCode: 503,
      statusMessage: "Event stream unavailable",
    });
  }

  // Record SSE connection
  await recordSseConnection(project.id);
  logSseEvent("connect", project.id, { userId: session.user!.id });

  pubsub.on("message", (subscribedChannel, message) => {
    if (subscribedChannel === channel && isConnected) {
      try {
        const parsed = JSON.parse(message) as
          ProjectEvent | { type: typeof MEMBERSHIP_REVOKED; userId: string };
        // A control message, never forwarded: it ends this person's stream.
        if (parsed.type === MEMBERSHIP_REVOKED) {
          if (parsed.userId === session.user!.id) void eventStream.close();
          return;
        }
        sendEvent(parsed);
      } catch (err) {
        log.warn({ err, channel }, "dropped an unparseable event message");
      }
    }
  });

  pubsub.on("error", (err) => {
    log.error({ err, channel }, "Redis pub/sub error; closing the stream");
    void eventStream.close();
  });

  queueMicrotask(() => {
    void eventStream.push({ event: "connected", data: "{}" });
  });

  return eventStream.send();
});
