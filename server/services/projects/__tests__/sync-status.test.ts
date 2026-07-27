import { describe, expect, it } from "vitest";

import { toDate } from "#server/services/projects/sync-status";

describe("toDate", () => {
  it("returns null for null/undefined", () => {
    expect(toDate(null)).toBeNull();
    expect(toDate(undefined)).toBeNull();
  });

  it("returns null for an empty string", () => {
    expect(toDate("")).toBeNull();
  });

  it("passes through a valid Date", () => {
    const date = new Date("2026-07-14T03:00:00.000Z");
    expect(toDate(date)).toEqual(date);
  });

  it("parses a valid date string", () => {
    expect(toDate("2026-07-14T03:00:00.000Z")).toEqual(
      new Date("2026-07-14T03:00:00.000Z"),
    );
  });

  it("returns null for an Invalid Date instance", () => {
    // This is the exact failure mode `.mapWith` can produce when Postgres
    // decodes a `timestamp 'infinity'` (or any other unparseable value): an
    // `Invalid Date`, which is truthy, so a bare `!value` guard lets it
    // through and a later `.toISOString()` throws a RangeError.
    expect(toDate(new Date(Number.NaN))).toBeNull();
  });

  it("returns null for an unparseable date string", () => {
    expect(toDate("not-a-date")).toBeNull();
  });
});
