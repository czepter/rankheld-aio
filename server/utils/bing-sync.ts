import { queues } from "#server/workers/queues";

export type BingSyncTriggerKind = "scheduled" | "connect" | "manual";

/** Payload of a `bing-sync` job. */
export type BingSyncJobData = {
  projectId: number;
  siteId: number;
  trigger: BingSyncTriggerKind;
};

/**
 * The job id carries the minute, so a double click makes one job. A finished
 * job stays in the queue's history for days, so a fixed id would make every
 * later sync of the site a no-op.
 */
function minuteBucket(now: Date = new Date()) {
  return Math.floor(now.getTime() / 60_000);
}

function dayBucket(now: Date = new Date()) {
  return now.toISOString().slice(0, 10).replaceAll("-", "");
}

export function bingSyncJobId(
  siteId: number,
  trigger: BingSyncTriggerKind,
  now: Date = new Date(),
): string {
  return trigger === "scheduled"
    ? // One nightly job per site and day.
      `bing-sync-${siteId}-${dayBucket(now)}`
    : `bing-sync-${siteId}-${trigger}-${minuteBucket(now)}`;
}

/** Queues one sync of a Bing site. Onboarding and manual runs outrank the nightly one (BullMQ: lower number first). */
export async function enqueueBingSync(
  args: BingSyncJobData,
  now: Date = new Date(),
) {
  await queues.bingSync.add(
    `${args.siteId}-sync`,
    {
      projectId: args.projectId,
      siteId: args.siteId,
      trigger: args.trigger,
    } satisfies BingSyncJobData,
    {
      priority: args.trigger === "scheduled" ? 10 : 5,
      jobId: bingSyncJobId(args.siteId, args.trigger, now),
    },
  );
}
