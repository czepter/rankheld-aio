import { describe, expect, it, vi } from "vitest";

// Arithmetic only; the loaders that read the database are not under test here.
vi.mock("#server/repositories/project-spend-limit.repo", () => ({}));
vi.mock("#server/repositories/provider-cost.repo", () => ({}));
vi.mock("#server/repositories/spend-reservation.repo", () => ({}));
vi.mock("#server/services/settings/instance-settings", () => ({}));

const { effectiveLimit, fits, firstExceeded, spendPeriods } =
  await import("../limits");

describe("spendPeriods", () => {
  it("names the UTC day and the first day of its month", () => {
    expect(spendPeriods(new Date("2026-12-31T23:59:59Z"))).toEqual({
      day: "2026-12-31",
      monthStart: "2026-12-01",
    });
  });
});

describe("effectiveLimit", () => {
  it("holds an ad-hoc request to the ceiling and scheduled work to the whole limit", () => {
    expect(effectiveLimit(10, "adhoc", 90)).toBeCloseTo(9);
    expect(effectiveLimit(10, "scheduled", 90)).toBe(10);
  });
});

describe("fits", () => {
  it("passes without a limit", () => {
    expect(fits(1e9, 1e9, null, "adhoc", 90)).toBe(true);
  });

  it("refuses an ad-hoc request that crosses the ceiling but lets scheduled work use it", () => {
    // limit 10.00, committed 8.99: 9.00 is the ceiling.
    expect(fits(8.99, 0.02, 10, "adhoc", 90)).toBe(false);
    expect(fits(8.99, 0.02, 10, "scheduled", 90)).toBe(true);
  });

  it("allows a request that lands exactly on the limit", () => {
    expect(fits(0.95, 0.05, 1, "scheduled", 90)).toBe(true);
    // 0.1 + 0.2 style float noise must not tip it over
    expect(fits(0.1, 0.2, 0.3, "scheduled", 90)).toBe(true);
  });

  it("refuses scheduled work that would cross the limit itself", () => {
    expect(fits(9.99, 0.02, 10, "scheduled", 90)).toBe(false);
  });
});

describe("firstExceeded", () => {
  const none = {
    projectMonth: null,
    instanceDay: null,
    instanceMonth: null,
  };
  const committed = { projectMonth: 0.95, instanceDay: 5, instanceMonth: 50 };

  it("returns null when nothing is limited", () => {
    expect(
      firstExceeded(
        committed,
        { projectUsd: 1, actualUsd: 1 },
        none,
        "adhoc",
        90,
      ),
    ).toBeNull();
  });

  it("refuses with the project scope: limit 1.00, spent 0.95, ad-hoc 0.06", () => {
    const error = firstExceeded(
      committed,
      { projectUsd: 0.06, actualUsd: 0.06 },
      { ...none, projectMonth: 1 },
      "adhoc",
      90,
    );
    expect(error?.scope).toBe("project_month");
    expect(error?.statusCode).toBe(402);
    // The figures stay on the error for the server; the message and data a
    // reader gets carry none until the guard decides who the reader is.
    expect(error).toMatchObject({
      limitUsd: 0.9,
      committedUsd: 0.95,
      requestedUsd: 0.06,
    });
    expect(error?.data).toEqual({
      code: "spend_limit_reached",
      scope: "project_month",
    });
    expect(error?.withVisibility("all").data).toMatchObject({
      limitUsd: 0.9,
      committedUsd: 0.95,
      requestedUsd: 0.06,
    });
  });

  it("names the project limit before the day and the month limit", () => {
    const error = firstExceeded(
      committed,
      { projectUsd: 100, actualUsd: 100 },
      { projectMonth: 1, instanceDay: 1, instanceMonth: 1 },
      "scheduled",
      90,
    );
    expect(error?.scope).toBe("project_month");
  });

  it("counts the provider cost against the instance limits, not the charge", () => {
    // A task shared by two projects: each is charged 0.0018, the provider 0.0018 once.
    const error = firstExceeded(
      { projectMonth: 0, instanceDay: 0, instanceMonth: 0 },
      { projectUsd: 0.0018, actualUsd: 0.0018 },
      { ...none, instanceDay: 0.0025 },
      "scheduled",
      90,
    );
    expect(error).toBeNull();
  });
});
