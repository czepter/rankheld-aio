/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the module under test. */
import { describe, expect, it, vi } from "vitest";

// BullMQ omits a counter entirely when a queue has never held that job state,
// so the summary has to fill the gaps rather than pass undefined to the UI.
const sparse = {
  getJobCounts: vi.fn().mockResolvedValue({ waiting: 4, active: 1 }),
};
const full = {
  getJobCounts: vi.fn().mockResolvedValue({
    waiting: 0,
    active: 0,
    completed: 12,
    failed: 2,
    delayed: 1,
    paused: 0,
  }),
};
vi.mock("#server/workers/queues", () => ({
  queues: { sparseQueue: sparse, fullQueue: full },
}));

import { getQueueSummaries } from "../queue-summary";

describe("getQueueSummaries", () => {
  it("reports every counter, defaulting the ones BullMQ leaves out", async () => {
    const summaries = await getQueueSummaries();
    const bySparse = summaries.find((s) => s.queueName === "sparseQueue");

    expect(bySparse).toEqual({
      queueName: "sparseQueue",
      waiting: 4,
      active: 1,
      completed: 0,
      failed: 0,
      delayed: 0,
      paused: 0,
    });
  });

  it("covers every queue", async () => {
    const summaries = await getQueueSummaries();

    expect(summaries.map((s) => s.queueName).sort()).toEqual([
      "fullQueue",
      "sparseQueue",
    ]);
    expect(summaries.find((s) => s.queueName === "fullQueue")?.failed).toBe(2);
  });
});
