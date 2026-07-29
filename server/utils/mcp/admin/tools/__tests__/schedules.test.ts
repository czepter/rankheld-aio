/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the module under test. */
import { describe, expect, it, vi } from "vitest";

vi.mock("#server/services/scheduling/worker-task-schedules", () => ({
  workerTaskScheduleDefinitions: [
    {
      id: "daily-serp-tracking",
      label: "Daily SERP tracking",
      taskName: "daily-serp-tracking",
      cronExpression: "0 4 * * *",
    },
  ],
  listWorkerTaskSchedulesWithLastRuns: vi
    .fn()
    .mockResolvedValue([
      {
        id: "daily-serp-tracking",
        label: "Daily SERP tracking",
        lastRun: null,
      },
    ]),
  triggerWorkerTaskSchedule: vi
    .fn()
    .mockResolvedValue({ queued: 5, skipped: 1 }),
}));

import { adminListSchedulesDef, adminTriggerScheduleDef } from "../schedules";
import { triggerWorkerTaskSchedule } from "#server/services/scheduling/worker-task-schedules";

const ctx = {
  principal: { kind: "admin", subject: "admin" } as const,
  sessionId: "s",
  requestId: "r",
  secret: "x",
  nowMs: () => 0,
};

describe("schedule tools", () => {
  it("admin_list_schedules returns schedules with last runs", async () => {
    const out = await adminListSchedulesDef.run({ input: {}, ctx });
    expect(out).toEqual({
      schedules: [
        {
          id: "daily-serp-tracking",
          label: "Daily SERP tracking",
          lastRun: null,
        },
      ],
    });
  });

  it("admin_trigger_schedule triggers the given schedule", async () => {
    const out = await adminTriggerScheduleDef.run({
      input: { scheduleId: "daily-serp-tracking" },
      ctx,
    });
    expect(triggerWorkerTaskSchedule).toHaveBeenCalledWith(
      "daily-serp-tracking",
    );
    expect(out).toEqual({
      scheduleId: "daily-serp-tracking",
      queued: 5,
      skipped: 1,
    });
  });

  it("admin_trigger_schedule is marked destructive", () => {
    expect(adminTriggerScheduleDef.destructive).toBe(true);
    expect(adminListSchedulesDef.destructive).toBe(false);
  });
});
