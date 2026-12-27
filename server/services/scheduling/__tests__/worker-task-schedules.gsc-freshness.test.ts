import { describe, expect, it, vi } from "vitest";

import { triggerWorkerTaskSchedule } from "../worker-task-schedules";

function createQueueStubs() {
  const noopAdd = vi.fn(async () => undefined);
  return {
    gscFreshnessProbe: { add: vi.fn(async () => undefined) },
    gscIncremental: { add: noopAdd },
    gscSiteHealth: { add: noopAdd },
    pageDiscovery: { add: vi.fn(async () => undefined) },
    renderingDetect: { add: noopAdd },
    cwvScheduled: { add: noopAdd },
    t2Derive: { add: noopAdd },
    serpEnqueue: { add: noopAdd },
    serpCatchUp: { add: noopAdd },
    dataforseoLocationsSync: { add: noopAdd },
    serpVolume: { add: noopAdd },
    onpageRollup: { add: noopAdd },
    rankingSummary: { add: noopAdd },
    rankingAlerts: { add: noopAdd },
    recommendations: { add: noopAdd },
    maintenance: { add: noopAdd },
    searchOpportunities: { add: noopAdd },
    gaIncremental: { add: noopAdd },
    bingSync: { add: noopAdd },
    backlinkArchive: { add: noopAdd },
    domainWatch: { add: noopAdd },
    aiVisibilityRun: { add: noopAdd },
  };
}

describe("triggerWorkerTaskSchedule (gsc-freshness-probe)", () => {
  it("skips expired and missing GSC connections and queues healthy properties", async () => {
    const queues = createQueueStubs();
    const recordAuditEvent = vi.fn(async () => true);

    const result = await triggerWorkerTaskSchedule("gsc-freshness-probe", {
      listProperties: vi.fn(
        async () =>
          [
            {
              id: 11,
              projectId: 101,
              gscConnection: { reauthRequiredAt: null },
            },
            {
              id: 12,
              projectId: 102,
              gscConnection: {
                reauthRequiredAt: new Date("2026-06-24T00:00:00.000Z"),
              },
            },
            {
              id: 13,
              projectId: 103,
              gscConnection: null,
            },
          ] as unknown as Awaited<
            ReturnType<
              typeof import("../fanout").listGscPropertiesWithConnection
            >
          >,
      ),
      queues,
      recordAuditEvent,
      now: () => 1700000000000,
    });

    expect(result).toEqual({
      scheduleId: "gsc-freshness-probe",
      queued: 1,
      skipped: 2,
    });
    expect(queues.gscFreshnessProbe.add).toHaveBeenCalledTimes(1);
    expect(queues.gscFreshnessProbe.add).toHaveBeenCalledWith(
      "gsc-freshness-probe-manual-11-1700000000000",
      {
        projectGscPropertyId: 11,
        projectId: 101,
        triggeredBy: "admin-manual",
      },
      { priority: 5 },
    );
    expect(recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        source: "admin",
        eventType: "queued",
        taskName: "gsc-freshness-probe",
        queueName: "gsc-freshness-probe",
        projectId: 101,
        projectGscPropertyId: 11,
        status: "pending",
      }),
    );
    expect(recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        source: "admin",
        eventType: "completed",
        taskName: "gsc-freshness-probe",
        status: "success",
        summary: { queued: 1, skipped: 2 },
      }),
    );
  });

  it("still queues daily-page-discovery when reauthRequiredAt is set", async () => {
    const queues = createQueueStubs();
    const recordAuditEvent = vi.fn(async () => true);

    const result = await triggerWorkerTaskSchedule("daily-page-discovery", {
      listProperties: vi.fn(
        async () =>
          [
            {
              id: 12,
              projectId: 102,
              gscConnection: {
                reauthRequiredAt: new Date("2026-06-24T00:00:00.000Z"),
              },
            },
          ] as unknown as Awaited<
            ReturnType<
              typeof import("../fanout").listGscPropertiesWithConnection
            >
          >,
      ),
      queues,
      recordAuditEvent,
      now: () => 1700000000000,
    });

    expect(result).toEqual({
      scheduleId: "daily-page-discovery",
      queued: 1,
      skipped: 0,
    });
    expect(queues.pageDiscovery.add).toHaveBeenCalledTimes(1);
  });
});
