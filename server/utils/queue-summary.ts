import type { Queue } from "bullmq";

/**
 * Job counts per BullMQ queue.
 *
 * This lives in `utils/` rather than `services/` on purpose: the counts come
 * from `#server/workers/queues`, and workers are an adapter. A service may not
 * import one (see the layering rules in AGENTS.md), so the shared helper sits
 * at adapter level, where both the admin MCP tool and the admin API route can
 * reach it without either duplicating the other.
 */
export type QueueSummary = {
  queueName: string;
  waiting: number;
  active: number;
  completed: number;
  failed: number;
  delayed: number;
  paused: number;
};

const count = (counts: Record<string, number>, key: string) => counts[key] ?? 0;

export async function getQueueSummaries(): Promise<QueueSummary[]> {
  const { queues } = (await import("#server/workers/queues")) as {
    queues: Record<string, Queue>;
  };

  return Promise.all(
    Object.entries(queues).map(async ([queueName, queue]) => {
      const counts = await queue.getJobCounts();

      return {
        queueName,
        waiting: count(counts, "waiting"),
        active: count(counts, "active"),
        completed: count(counts, "completed"),
        failed: count(counts, "failed"),
        delayed: count(counts, "delayed"),
        paused: count(counts, "paused"),
      };
    }),
  );
}
