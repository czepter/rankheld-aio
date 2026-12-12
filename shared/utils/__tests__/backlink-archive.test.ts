import { describe, expect, it } from "vitest";

import {
  archiveMonthlyCostUsd,
  backlinkSnapshotPriceUsd,
  daysBetween,
  historyDateFrom,
  isArchiveDue,
  isBacklinkArchiveInterval,
  monthStartOf,
  utcDayOf,
} from "../backlink-archive";

describe("isArchiveDue", () => {
  it("is never due while the archive is off", () => {
    expect(isArchiveDue("off", null, "2027-03-03")).toBe(false);
  });

  it("is due when nothing was recorded yet", () => {
    expect(isArchiveDue("weekly", null, "2027-03-03")).toBe(true);
    expect(isArchiveDue("daily", null, "2027-03-03")).toBe(true);
  });

  it("weekly: a snapshot on day 1 makes days 2 to 7 not due and day 8 due", () => {
    const last = "2027-03-03";
    const days = ["04", "05", "06", "07", "08", "09", "10"];
    expect(
      days.map((d) => isArchiveDue("weekly", last, `2027-03-${d}`)),
    ).toEqual([false, false, false, false, false, false, true]);
  });

  it("daily: due on every day after the last one, not twice a day", () => {
    expect(isArchiveDue("daily", "2027-03-03", "2027-03-03")).toBe(false);
    expect(isArchiveDue("daily", "2027-03-03", "2027-03-04")).toBe(true);
  });

  it("counts across a month and year end", () => {
    expect(daysBetween("2026-12-28", "2027-01-04")).toBe(7);
    expect(isArchiveDue("weekly", "2026-12-28", "2027-01-04")).toBe(true);
    expect(isArchiveDue("weekly", "2026-12-28", "2027-01-03")).toBe(false);
  });
});

describe("the monthly cost of recording", () => {
  it("prices one snapshot as a task plus one row", () => {
    expect(backlinkSnapshotPriceUsd()).toBe(0.024036);
  });

  it("weekly costs an average of 4.35 snapshots and at most 5 a month", () => {
    const weekly = archiveMonthlyCostUsd("weekly");
    expect(weekly.runs).toBe(5);
    expect(weekly.maxUsd).toBeCloseTo(5 * 0.024036, 6);
    expect(weekly.expectedUsd).toBeCloseTo((30.4375 / 7) * 0.024036, 5);
  });

  it("daily costs about seven times weekly", () => {
    const daily = archiveMonthlyCostUsd("daily");
    expect(daily.runs).toBe(31);
    expect(
      daily.expectedUsd / archiveMonthlyCostUsd("weekly").expectedUsd,
    ).toBeCloseTo(7, 2);
  });

  it("off costs nothing", () => {
    expect(archiveMonthlyCostUsd("off")).toEqual({
      expectedUsd: 0,
      maxUsd: 0,
      runs: 0,
    });
  });
});

describe("dates", () => {
  it("asks for the current month and the eleven before it", () => {
    expect(historyDateFrom(new Date("2027-03-15T10:00:00Z"), 12)).toBe(
      "2026-04-01",
    );
    expect(historyDateFrom(new Date("2027-01-01T00:00:00Z"), 12)).toBe(
      "2026-02-01",
    );
  });

  it("reads UTC days and months", () => {
    expect(utcDayOf(new Date("2027-03-03T23:59:59Z"))).toBe("2027-03-03");
    expect(monthStartOf("2027-03")).toBe("2027-03-01");
    expect(monthStartOf("2027-03-17")).toBe("2027-03-01");
  });

  it("knows its intervals", () => {
    expect(isBacklinkArchiveInterval("weekly")).toBe(true);
    expect(isBacklinkArchiveInterval("hourly")).toBe(false);
  });
});
