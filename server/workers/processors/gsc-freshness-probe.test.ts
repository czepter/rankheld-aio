import { afterEach, describe, expect, it, vi } from "vitest";

import { captureLogs, type LogCapture } from "#server/test/log-capture";
import {
  detectDailyFreshnessChange,
  processGscFreshnessProbe,
} from "./gsc-freshness-probe";
import { GscClientError } from "../lib/gsc-client";

describe("detectDailyFreshnessChange", () => {
  it("detects a new remote date", () => {
    const change = detectDailyFreshnessChange({
      remoteRows: [
        {
          date: "2026-06-23",
          clicks: 10,
          impressions: 100,
          ctr: 0.1,
          position: 3.2,
        },
      ],
      localRows: [],
    });

    expect(change).toMatchObject({
      reason: "new_date",
      latestRemoteDate: "2026-06-23",
      changedDates: ["2026-06-23"],
    });
  });

  it("detects changed data for an existing date", () => {
    const change = detectDailyFreshnessChange({
      remoteRows: [
        {
          date: "2026-06-23",
          clicks: 11,
          impressions: 110,
          ctr: 0.1,
          position: 3.2,
        },
      ],
      localRows: [
        {
          date: "2026-06-23",
          clicks: 10,
          impressions: 100,
          ctr: 0.1,
          position: 3.2,
        },
      ],
    });

    expect(change).toMatchObject({
      reason: "changed_data",
      latestRemoteDate: "2026-06-23",
      changedDates: ["2026-06-23"],
    });
  });

  it("does not report tiny floating point drift as changed data", () => {
    const change = detectDailyFreshnessChange({
      remoteRows: [
        {
          date: "2026-06-23",
          clicks: 10,
          impressions: 100,
          ctr: 0.10000001,
          position: 3.20000001,
        },
      ],
      localRows: [
        {
          date: "2026-06-23",
          clicks: 10,
          impressions: 100,
          ctr: 0.1,
          position: 3.2,
        },
      ],
    });

    expect(change).toBeNull();
  });
});

describe("processGscFreshnessProbe", () => {
  let logs: LogCapture | null = null;

  afterEach(() => {
    logs?.restore();
    logs = null;
  });

  it("queues incremental sync when the date-only probe finds changed data", async () => {
    const incrementalAdd = vi.fn(async () => undefined);

    const result = await processGscFreshnessProbe(
      {
        id: "probe-1",
        data: {
          projectGscPropertyId: 92,
          projectId: 17,
          triggeredBy: "three-hour-cron",
        },
      },
      {
        now: () => new Date("2026-06-25T12:00:00.000Z"),
        loadProperty: vi.fn(async () => ({
          id: 92,
          projectId: 17,
          propertyUrl: "sc-domain:example.com",
          gscConnection: {
            accessTokenEncrypted: "enc-access",
            refreshTokenEncrypted: "enc-refresh",
            googleAccountEmail: "owner@example.com",
            reauthRequiredAt: null,
          },
        })),
        queryRemoteDailyRows: vi.fn(async () => [
          {
            date: "2026-06-24",
            clicks: 12,
            impressions: 130,
            ctr: 0.09230769,
            position: 2.8,
          },
        ]),
        loadLocalDailyRows: vi.fn(async () => [
          {
            date: "2026-06-24",
            clicks: 10,
            impressions: 100,
            ctr: 0.1,
            position: 3,
          },
        ]),
        queues: {
          gscIncremental: { add: incrementalAdd },
        },
      },
    );

    expect(result).toMatchObject({
      status: "queued",
      reason: "changed_data",
      latestRemoteDate: "2026-06-24",
      changedDates: ["2026-06-24"],
    });
    expect(incrementalAdd).toHaveBeenCalledWith(
      expect.stringMatching(/^gsc-incremental-probe-92-2026-06-24-/),
      {
        projectGscPropertyId: 92,
        projectId: 17,
        triggeredBy: "three-hour-cron",
      },
      // RE-RECORDED: retry + retention are the gsc-incremental queue's
      // defaultJobOptions now; `priority` is the only real override.
      { priority: 5 },
    );
  });

  it("skips incremental sync when the date-only probe matches stored data and logs at debug level", async () => {
    const incrementalAdd = vi.fn(async () => undefined);
    logs = captureLogs();

    const result = await processGscFreshnessProbe(
      {
        id: "probe-1",
        data: {
          projectGscPropertyId: 92,
          projectId: 17,
          triggeredBy: "three-hour-cron",
        },
      },
      {
        now: () => new Date("2026-06-25T12:00:00.000Z"),
        loadProperty: vi.fn(async () => ({
          id: 92,
          projectId: 17,
          propertyUrl: "sc-domain:example.com",
          gscConnection: {
            accessTokenEncrypted: "enc-access",
            refreshTokenEncrypted: "enc-refresh",
            googleAccountEmail: "owner@example.com",
            reauthRequiredAt: null,
          },
        })),
        queryRemoteDailyRows: vi.fn(async () => [
          {
            date: "2026-06-24",
            clicks: 10,
            impressions: 100,
            ctr: 0.1,
            position: 3,
          },
        ]),
        loadLocalDailyRows: vi.fn(async () => [
          {
            date: "2026-06-24",
            clicks: 10,
            impressions: 100,
            ctr: 0.1,
            position: 3,
          },
        ]),
        queues: {
          gscIncremental: { add: incrementalAdd },
        },
      },
    );

    expect(result).toMatchObject({
      status: "skipped",
      reason: "no_new_or_changed_daily_data",
      latestRemoteDate: "2026-06-24",
    });
    expect(incrementalAdd).not.toHaveBeenCalled();
    expect(logs.at("info")).toHaveLength(0);
    expect(logs.at("debug")).toContainEqual(
      expect.objectContaining({
        level: "debug",
        projectGscPropertyId: 92,
        msg: "no new or changed daily data; nothing queued",
      }),
    );
  });

  it("notifies the project owner when Google authorization expired", async () => {
    const notifyAuthExpired = vi.fn(async () => ({ status: "sent" as const }));
    const authError = new GscClientError(
      "Google authorization expired or was revoked.",
      "AUTH_ERROR",
    );

    await expect(
      processGscFreshnessProbe(
        {
          id: "probe-1",
          data: {
            projectGscPropertyId: 92,
            projectId: 17,
            triggeredBy: "three-hour-cron",
          },
        },
        {
          loadProperty: vi.fn(async () => ({
            id: 92,
            projectId: 17,
            propertyUrl: "sc-domain:example.com",
            gscConnection: { id: 5 },
          })),
          queryRemoteDailyRows: vi.fn(async () => {
            throw authError;
          }),
          loadLocalDailyRows: vi.fn(async () => []),
          queues: {
            gscIncremental: { add: vi.fn(async () => undefined) },
          },
          notifyAuthExpired,
        },
      ),
      // An expired-credentials failure now dead-letters instead of retrying
      // forever: the probe throws UnrecoverableError, preserving the original
      // message. It used to rethrow the raw GscClientError.
    ).rejects.toMatchObject({ message: authError.message });

    expect(notifyAuthExpired).toHaveBeenCalledWith({
      projectId: 17,
      projectGscPropertyId: 92,
      trigger: "gsc-freshness-probe",
    });
  });

  it("skips without querying Google or enqueueing when the connection requires reauthorization", async () => {
    const queryRemoteDailyRows = vi.fn(async () => []);
    const loadLocalDailyRows = vi.fn(async () => []);
    const incrementalAdd = vi.fn(async () => undefined);
    const notifyAuthExpired = vi.fn(async () => ({ status: "sent" as const }));

    const result = await processGscFreshnessProbe(
      {
        id: "probe-expired",
        data: {
          projectGscPropertyId: 92,
          projectId: 17,
          triggeredBy: "three-hour-cron",
        },
      },
      {
        now: () => new Date("2026-06-25T12:00:00.000Z"),
        loadProperty: vi.fn(async () => ({
          id: 92,
          projectId: 17,
          propertyUrl: "sc-domain:example.com",
          gscConnection: {
            accessTokenEncrypted: "enc-access",
            refreshTokenEncrypted: "enc-refresh",
            googleAccountEmail: "owner@example.com",
            reauthRequiredAt: new Date("2026-06-24T00:00:00.000Z"),
          },
        })),
        queryRemoteDailyRows,
        loadLocalDailyRows,
        queues: {
          gscIncremental: { add: incrementalAdd },
        },
        notifyAuthExpired,
      },
    );

    expect(result).toEqual({
      status: "skipped",
      reason: "reauth_required",
      latestRemoteDate: null,
      checkedDates: 0,
      queued: 0,
    });
    expect(queryRemoteDailyRows).not.toHaveBeenCalled();
    expect(loadLocalDailyRows).not.toHaveBeenCalled();
    expect(incrementalAdd).not.toHaveBeenCalled();
    expect(notifyAuthExpired).not.toHaveBeenCalled();
  });
});
