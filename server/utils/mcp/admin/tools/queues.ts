import { z } from "zod";
import type { ToolDef } from "#server/utils/mcp/sdk/tool-wrapper";

async function getQueues() {
  const { queues } = await import("#server/workers/queues");
  return queues as Record<string, any>;
}

function resolveQueue(queues: Record<string, any>, name: string) {
  const queue = queues[name];
  if (!queue) throw new Error(`Unknown queue: ${name}`);
  return queue;
}

export const adminListQueuesDef: ToolDef<Record<string, never>> = {
  name: "admin_list_queues",
  description:
    "List all BullMQ queues with job counts (waiting/active/completed/failed/delayed/paused).",
  inputSchema: z.object({}),
  outputSchema: z.object({ queues: z.array(z.any()) }),
  destructive: false,
  annotations: { readOnlyHint: true },
  async run() {
    const queues = await getQueues();
    const entries = await Promise.all(
      Object.entries(queues).map(async ([queueName, queue]) => {
        const counts = await queue.getJobCounts();
        return { queueName, ...counts };
      }),
    );
    return { queues: entries };
  },
};

const inspectInput = z.object({
  queueName: z.string(),
  start: z.number().int().min(0).default(0),
  end: z.number().int().min(0).max(200).default(50),
});

export const adminInspectFailedJobsDef: ToolDef<z.infer<typeof inspectInput>> = {
  name: "admin_inspect_failed_jobs",
  description: "List failed jobs in a queue (id, name, failedReason, attempts, timestamp).",
  inputSchema: inspectInput,
  outputSchema: z.object({ jobs: z.array(z.any()) }),
  destructive: false,
  annotations: { readOnlyHint: true },
  async run({ input }) {
    const queues = await getQueues();
    const queue = resolveQueue(queues, input.queueName);
    const failed = await queue.getFailed(input.start, input.end);
    const jobs = failed.map((job: any) => ({
      id: job.id,
      name: job.name,
      failedReason: job.failedReason,
      attemptsMade: job.attemptsMade,
      timestamp: job.timestamp,
    }));
    return { jobs };
  },
};

const RETRY_ALL_CAP = 1000;

const retryInput = z.object({
  queueName: z.string(),
  jobIds: z.array(z.string()).optional(),
  confirmToken: z.string().optional(),
});

export const adminRetryFailedJobsDef: ToolDef<z.infer<typeof retryInput>> = {
  name: "admin_retry_failed_jobs",
  description:
    "Retry failed jobs in a queue, by explicit jobIds or all failed. Destructive: requires a confirmToken.",
  inputSchema: retryInput,
  outputSchema: z.object({ queueName: z.string(), retried: z.number(), truncated: z.boolean() }),
  destructive: true,
  annotations: { destructiveHint: true },
  async run({ input }) {
    const queues = await getQueues();
    const queue = resolveQueue(queues, input.queueName);
    let ids: string[];
    let truncated: boolean;
    if (input.jobIds) {
      ids = input.jobIds;
      truncated = false;
    } else {
      const failedJobs = await queue.getFailed(0, RETRY_ALL_CAP);
      ids = failedJobs.map((job: any) => String(job.id));
      truncated = failedJobs.length === RETRY_ALL_CAP;
    }
    let retried = 0;
    for (const id of ids) {
      const job = await queue.getJob(id);
      if (job) {
        await job.retry();
        retried++;
      }
    }
    return { queueName: input.queueName, retried, truncated };
  },
};

const drainInput = z.object({
  queueName: z.string(),
  confirmToken: z.string().optional(),
});

export const adminDrainQueueDef: ToolDef<z.infer<typeof drainInput>> = {
  name: "admin_drain_queue",
  description:
    "Drain (remove waiting + delayed jobs from) a queue. Destructive: requires a confirmToken.",
  inputSchema: drainInput,
  outputSchema: z.object({ drained: z.string() }),
  destructive: true,
  annotations: { destructiveHint: true },
  async run({ input }) {
    const queues = await getQueues();
    const queue = resolveQueue(queues, input.queueName);
    await queue.drain();
    return { drained: input.queueName };
  },
};
