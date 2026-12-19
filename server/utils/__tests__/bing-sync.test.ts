import { afterEach, describe, expect, it, vi } from "vitest";

const add = vi.hoisted(() => vi.fn());
vi.mock("#server/workers/queues", () => ({
  queues: { bingSync: { add } },
}));

const { bingSyncJobId, enqueueBingSync } = await import("../bing-sync");

describe("enqueueBingSync", () => {
  afterEach(() => add.mockClear());

  it("names the job after the site and passes the payload on", async () => {
    await enqueueBingSync({ projectId: 3, siteId: 7, trigger: "connect" });

    const [name, data] = add.mock.calls[0]!;
    expect(name).toBe("7-sync");
    expect(data).toEqual({ projectId: 3, siteId: 7, trigger: "connect" });
  });

  it("ranks the nightly run below onboarding and manual runs", async () => {
    await enqueueBingSync({ projectId: 3, siteId: 7, trigger: "scheduled" });
    await enqueueBingSync({ projectId: 3, siteId: 7, trigger: "connect" });
    await enqueueBingSync({ projectId: 3, siteId: 7, trigger: "manual" });

    expect(add.mock.calls.map((call) => call[2].priority)).toEqual([10, 5, 5]);
  });

  it("makes one job of a double click, but not of two days", () => {
    const at = new Date("2026-12-19T12:00:10Z");
    const soon = new Date("2026-12-19T12:00:40Z");
    const later = new Date("2026-12-19T12:05:00Z");

    expect(bingSyncJobId(7, "manual", at)).toBe(
      bingSyncJobId(7, "manual", soon),
    );
    expect(bingSyncJobId(7, "manual", at)).not.toBe(
      bingSyncJobId(7, "manual", later),
    );
    expect(bingSyncJobId(7, "scheduled", at)).toBe("bing-sync-7-20261219");
    expect(
      bingSyncJobId(7, "scheduled", new Date("2026-12-20T04:15:00Z")),
    ).toBe("bing-sync-7-20261220");
  });

  it("keeps ':' out of job ids, which BullMQ rejects", () => {
    expect(bingSyncJobId(7, "connect")).not.toContain(":");
  });
});
