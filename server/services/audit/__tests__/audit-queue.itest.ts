import { afterAll, expect, it } from "vitest";

import { describeIntegration } from "#server/test/harness";
import { queues } from "#server/workers/queues";
import { enqueueRun, hasRunJob, removeRunJob } from "../queue";

/** Against a real Redis: job ids and states are what cancel relies on. */
describeIntegration("audit run jobs", () => {
  const runId = 900_000_000 + (Date.now() % 1_000_000);

  afterAll(async () => {
    await queues.siteAudit.close();
  });

  it("queues one job per run, sees it and removes it", async () => {
    expect(await hasRunJob(runId)).toBe(false);
    await enqueueRun(runId, 7);
    await enqueueRun(runId, 7);
    expect(await hasRunJob(runId)).toBe(true);
    const job = await queues.siteAudit.getJob(`audit-run-${runId}`);
    expect(job?.data).toEqual({ runId, projectId: 7 });

    await removeRunJob(runId);
    expect(await hasRunJob(runId)).toBe(false);
  });
});
