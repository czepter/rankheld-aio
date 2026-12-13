import { describe, expect, it, vi } from "vitest";

import {
  backfillWindows,
  incrementalWindow,
  incrementalWindows,
  todayInZone,
  windowsToFetch,
} from "../sync";
import { dailyRequest, landingPageRequest } from "../providers/google";
import {
  disallowedFields,
  GA_INCREMENTAL_DAYS,
  GA_ORGANIC_CHANNEL,
} from "../ga-fields";

vi.mock("#server/repositories/analytics-daily.repo", () => ({}));
vi.mock("#server/repositories/analytics-source.repo", () => ({}));
vi.mock("#server/repositories/page.repo", () => ({}));

describe("incrementalWindow", () => {
  it("covers exactly the last four days including today", () => {
    const window = incrementalWindow(new Date("2026-12-11T05:00:00Z"));
    expect(window).toEqual({ from: "2026-12-08", to: "2026-12-11" });
    const days =
      (Date.parse(window.to) - Date.parse(window.from)) / 86_400_000 + 1;
    expect(days).toBe(GA_INCREMENTAL_DAYS);
  });
});

describe("incrementalWindows", () => {
  const now = new Date("2026-12-11T05:00:00Z");
  const since = (lastSyncAt: string | null, months = 14) =>
    incrementalWindows(now, {
      backfillMonths: months,
      lastSyncAt: lastSyncAt ? new Date(lastSyncAt) : null,
    });

  it("is the last four days after a run of the same day", () => {
    for (const lastSyncAt of [null, "2026-12-11T04:00:00Z"]) {
      expect(since(lastSyncAt)).toEqual([
        { from: "2026-12-08", to: "2026-12-11" },
      ]);
    }
  });

  it("is five days after a run 24 hours ago, as every night", () => {
    expect(since("2026-12-10T05:00:00Z")).toEqual([
      { from: "2026-12-07", to: "2026-12-11" },
    ]);
  });

  it("goes back to three days before the last successful run, by month", () => {
    expect(since("2026-10-20T04:00:00Z")).toEqual([
      { from: "2026-10-17", to: "2026-10-31" },
      { from: "2026-11-01", to: "2026-11-30" },
      { from: "2026-12-01", to: "2026-12-11" },
    ]);
  });

  it("takes the day of the last run in the site's time zone", () => {
    expect(
      incrementalWindows(now, {
        timeZone: "Pacific/Auckland",
        backfillMonths: 14,
        lastSyncAt: new Date("2026-12-01T23:00:00Z"),
      }),
    ).toEqual([
      { from: "2026-11-29", to: "2026-11-30" },
      {
        from: "2026-12-01",
        to: "2026-12-11",
      },
    ]);
  });

  it("never goes back further than the backfill", () => {
    expect(since("2020-01-01T00:00:00Z", 1)).toEqual([
      { from: "2026-11-11", to: "2026-11-30" },
      { from: "2026-12-01", to: "2026-12-11" },
    ]);
  });
});

describe("backfillWindows", () => {
  it("covers 14 months without gaps or overlaps, month by month", () => {
    const now = new Date("2026-12-11T05:00:00Z");
    const windows = backfillWindows(now, 14);
    expect(windows[0]!.from).toBe("2025-10-11");
    expect(windows.at(-1)!.to).toBe("2026-12-11");
    for (let i = 1; i < windows.length; i += 1) {
      const previousEnd = Date.parse(windows[i - 1]!.to);
      expect(Date.parse(windows[i]!.from) - previousEnd).toBe(86_400_000);
    }
    for (const window of windows) {
      expect(window.from.slice(0, 7)).toBe(window.to.slice(0, 7));
    }
    expect(windows).toHaveLength(15);
  });

  it("clamps a day that the earlier month does not have", () => {
    const windows = backfillWindows(new Date("2026-03-31T00:00:00Z"), 1);
    expect(windows[0]!.from).toBe("2026-02-28");
  });
});

describe("sync requests", () => {
  const window = { from: "2026-01-01", to: "2026-01-31" };

  it("only use allowed fields and always filter to Organic Search", () => {
    for (const request of [
      dailyRequest(window, 0),
      landingPageRequest(window, 0),
    ]) {
      expect(disallowedFields(request)).toEqual([]);
      expect(JSON.stringify(request.dimensionFilter)).toContain(
        GA_ORGANIC_CHANNEL,
      );
    }
  });
});

describe("disallowedFields", () => {
  it("flags user-level dimensions", () => {
    expect(
      disallowedFields({
        startDate: "2026-01-01",
        endDate: "2026-01-02",
        dimensions: ["date", "userId"],
        metrics: ["sessions"],
        limit: 10,
        offset: 0,
      }),
    ).toEqual(["userId"]);
  });
});

describe("time zones", () => {
  it("uses the day of the property's zone for today", () => {
    // 23:30 UTC on 11 December is already the 12th in Auckland, still the 11th in Berlin.
    const now = new Date("2026-12-11T23:30:00Z");
    expect(todayInZone(now, "Pacific/Auckland")).toBe("2026-12-12");
    expect(todayInZone(now, "Europe/Berlin")).toBe("2026-12-12");
    expect(todayInZone(now, "America/Los_Angeles")).toBe("2026-12-11");
    expect(todayInZone(now, null)).toBe("2026-12-11");
    expect(todayInZone(now, "Not/AZone")).toBe("2026-12-11");
  });

  it("moves both windows with the zone", () => {
    const now = new Date("2026-12-11T00:30:00Z");
    expect(incrementalWindow(now, "America/Los_Angeles")).toEqual({
      from: "2026-12-07",
      to: "2026-12-10",
    });
    expect(backfillWindows(now, 1, "America/Los_Angeles").at(-1)!.to).toBe(
      "2026-12-10",
    );
  });
});

describe("windowsToFetch", () => {
  const windows = backfillWindows(new Date("2026-07-15T12:00:00Z"), 4);

  it("fetches everything when nothing is stored", () => {
    expect(windowsToFetch(windows, null)).toEqual(windows);
  });

  it("skips months before the last stored month and keeps that month", () => {
    const stored = { first: windows[0]!.from, last: windows[3]!.to };
    expect(windowsToFetch(windows, stored)).toEqual(windows.slice(3));
  });

  it("still fetches months older than the first stored day", () => {
    const stored = { first: windows[2]!.from, last: windows[3]!.to };
    expect(windowsToFetch(windows, stored)).toEqual([
      windows[0],
      windows[1],
      ...windows.slice(3),
    ]);
  });
});
