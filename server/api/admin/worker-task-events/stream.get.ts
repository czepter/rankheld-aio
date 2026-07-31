import { createError, createEventStream, defineEventHandler } from "h3";
import { getRedis } from "#server/infra/redis";

import { requireAdmin } from "~~/server/utils/require-admin";
import { WORKER_TASK_EVENTS_CHANNEL } from "#server/services/observability/worker-task-audit";
import { componentLogger } from "#server/infra/logger";

const log = componentLogger("workerTaskEventStream");

export default defineEventHandler(async (event) => {
  await requireAdmin(event);

  const eventStream = createEventStream(event);
  const pubsub = getRedis().duplicate({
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
        log.error(
          { err, channel: WORKER_TASK_EVENTS_CHANNEL },
          "failed to subscribe to the worker task event channel",
        );
        void eventStream.close();
      }
    });
  } catch (error) {
    pubsub.disconnect();
    log.error(
      { err: error, channel: WORKER_TASK_EVENTS_CHANNEL },
      "failed to subscribe to the worker task event channel",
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
    log.error(
      { err: error, channel: WORKER_TASK_EVENTS_CHANNEL },
      "Redis pub/sub error; closing the stream",
    );
    void eventStream.close();
  });

  queueMicrotask(() => {
    void eventStream.push({ event: "connected", data: "{}" });
  });

  return eventStream.send();
});
