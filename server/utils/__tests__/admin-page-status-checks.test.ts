import { describe, expect, it, vi } from "vitest";
import { enqueueAdminPageStatusChecks } from "../admin-page-status-checks";

describe("enqueueAdminPageStatusChecks", () => {
  it("queues base page status checks for existing pages", async () => {
    const queue = {
      add: vi.fn(async () => undefined),
    };

    const result = await enqueueAdminPageStatusChecks(
      [
        { id: 10, projectId: 1 },
        { id: 11, projectId: 1 },
      ],
      queue,
    );

    expect(result).toEqual({ queuedPages: 2 });
    expect(queue.add).toHaveBeenCalledTimes(2);
    expect(queue.add).toHaveBeenNthCalledWith(
      1,
      "page-status-check-10",
      { pageId: 10, projectId: 1 },
      {
        attempts: 3,
        backoff: { type: "exponential", delay: 2000 },
        removeOnComplete: true,
      },
    );
    expect(queue.add).toHaveBeenNthCalledWith(
      2,
      "page-status-check-11",
      { pageId: 11, projectId: 1 },
      {
        attempts: 3,
        backoff: { type: "exponential", delay: 2000 },
        removeOnComplete: true,
      },
    );
  });
});
