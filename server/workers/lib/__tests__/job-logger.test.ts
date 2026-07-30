import { afterEach, describe, expect, it } from "vitest";

import { captureLogs } from "#server/test/log-capture";
import { bindJobLogger, jobLogger } from "../job-logger";

/**
 * The correlation guarantee, stated as a test: a processor that asks for its
 * logger gets the one `createWorker()` bound, and every line it emits carries
 * the fields needed to reconstruct one job's story out of an interleaved
 * stream. Four processors run at concurrency 4; without this, the 32 lines
 * they emit have nothing to group by.
 */
describe("job logger binding", () => {
  let logs: ReturnType<typeof captureLogs> | null = null;

  afterEach(() => {
    logs?.restore();
    logs = null;
  });

  it("puts queue, jobId and attempt on every line a processor emits", () => {
    logs = captureLogs();
    const job = { id: "42", attemptsMade: 0, data: { projectId: 7 } };

    bindJobLogger(job, { queue: "gsc-backfill" });
    jobLogger(job).info({ rows: 1200 }, "backfill level completed");

    expect(logs.at("info")).toMatchObject([
      {
        queue: "gsc-backfill",
        jobName: "gsc-backfill",
        jobId: "42",
        attempt: 1,
        rows: 1200,
        msg: "backfill level completed",
      },
    ]);
  });

  it("reports attemptsMade + 1, so the first run is attempt 1 and not attempt 0", () => {
    logs = captureLogs();
    const job = { id: "42", attemptsMade: 2, data: {} };

    bindJobLogger(job, { queue: "serp-enqueue" });
    jobLogger(job).warn("retrying");

    expect(logs.at("warn")[0]).toMatchObject({ attempt: 3 });
  });

  it("returns a usable logger for a job it never bound, which is every unit test", () => {
    logs = captureLogs();
    const job = { data: { projectId: 1 } };

    expect(() => jobLogger(job).info("called outside a worker")).not.toThrow();
    expect(logs.at("info")).toHaveLength(1);
  });

  it("keeps two concurrent jobs on the same queue distinguishable", () => {
    logs = captureLogs();
    const first = { id: "1", attemptsMade: 0, data: {} };
    const second = { id: "2", attemptsMade: 0, data: {} };

    bindJobLogger(first, { queue: "page-status-check" });
    bindJobLogger(second, { queue: "page-status-check" });
    jobLogger(first).info("checking page");
    jobLogger(second).info("checking page");

    expect(logs.at("info").map((line) => line.jobId)).toEqual(["1", "2"]);
  });
});
