import { describe, expect, it, vi } from "vitest";

import { listWorkerTaskSchedules } from "../worker-task-schedules";

vi.mock("#server/db", () => ({
  db: {},
  schema: {},
  dialect: "postgres",
  runInTransaction: vi.fn(),
}));

describe("listWorkerTaskSchedules", () => {
  it("computes valid UTC nextRunAt timestamps for every registered schedule", () => {
    const from = new Date("2026-12-28T03:59:59.999Z");
    const schedules = listWorkerTaskSchedules(from);

    expect(schedules.length).toBeGreaterThan(0);
    for (const schedule of schedules) {
      expect(schedule.nextRunAt).toMatch(
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
      );
      expect(Date.parse(schedule.nextRunAt!)).toBeGreaterThan(from.getTime());
    }

    const dailySerp = schedules.find((s) => s.id === "daily-serp-tracking");
    expect(dailySerp?.nextRunAt).toBe("2026-12-28T04:00:00.000Z");

    const afterFire = listWorkerTaskSchedules(
      new Date("2026-12-28T04:00:00.000Z"),
    ).find((s) => s.id === "daily-serp-tracking");
    expect(afterFire?.nextRunAt).toBe("2026-12-29T04:00:00.000Z");
  });
});
