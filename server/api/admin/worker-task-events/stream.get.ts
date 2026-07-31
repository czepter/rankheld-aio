import { createError, createEventStream, defineEventHandler } from "h3";
import { Redis } from "ioredis";

import { requireAdmin } from "~~/server/utils/require-admin";
import { WORKER_TASK_EVENTS_CHANNEL } from "#server/services/observability/worker-task-audit";

const redis = new Redis(process.env.REDIS_URL || "redis://localhost:6379", {
  maxRetriesPerRequest: null,
});

export default defineEventHandler(async (event) => {
  await requireAdmin(event);

  const eventStream = createEventStream(event);
  const pubsub = redis.duplicate({
    enableReadyCheck: false,
  });
  let isConnected = true;

  const handleClose = () => {
    if (!isConnected) return;
    isConnected = false;
    pubsub.disconnect();
  };

  eventStream.onClosed(handleClose);

  try {
    await pubsub.subscribe(WORKER_TASK_EVENTS_CHANNEL, (err) => {
      if (err) {
        console.error(
          `Failed to subscribe to ${WORKER_TASK_EVENTS_CHANNEL}:`,
          err,
        );
        void eventStream.close();
      }
    });
  } catch (error) {
    pubsub.disconnect();
    console.error(
      `Failed to subscribe to ${WORKER_TASK_EVENTS_CHANNEL}:`,
      error,
    );
    throw createError({
      statusCode: 503,
      statusMessage: "Worker task event stream unavailable",
    });
  }

  pubsub.on("message", (channel, message) => {
    if (channel !== WORKER_TASK_EVENTS_CHANNEL || !isConnected) return;

    void eventStream.push({ data: message });
  });

  pubsub.on("error", (error) => {
    console.error(
      `Redis pub/sub error on ${WORKER_TASK_EVENTS_CHANNEL}:`,
      error,
    );
    void eventStream.close();
  });

  queueMicrotask(() => {
    void eventStream.push({ event: "connected", data: "{}" });
  });

  return eventStream.send();
});
