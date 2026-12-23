import { describe, expect, it, vi } from "vitest";

import { SpendLimitReachedError } from "../errors";

// Arithmetic only; the loaders that read the database are not under test here.
vi.mock("#server/repositories/project-spend-limit.repo", () => ({}));
vi.mock("#server/repositories/spend-reservation.repo", () => ({}));
vi.mock("#server/services/settings/instance-settings", () => ({}));

const { firstExceeded, nextMonthStart } = await import("../limits");

const none = { projectMonth: null, instanceDay: null, instanceMonth: null };
const committed = { projectMonth: 0, instanceDay: 0, instanceMonth: 0 };
const requested = { projectUsd: 0.1, actualUsd: 0.1 };
const account = (committedUsd: number) => ({
  capUsd: 1,
  committedUsd,
  requestedUsd: 0.1,
  remainingPlannedUsd: 0.4,
  resumesOn: "2026-08-01",
});

const check = (
  committedUsd: number,
  limits: Parameters<typeof firstExceeded>[2] = none,
) =>
  firstExceeded(
    committed,
    requested,
    limits,
    "adhoc",
    90,
    new Set(),
    account(committedUsd),
  );

describe("the account cap", () => {
  it("keeps the planned rankings free and takes no ad-hoc ceiling", () => {
    expect(check(0.5)).toBeNull();
    expect(check(0.51)).toMatchObject({
      scope: "account_month",
      resumesOn: "2026-08-01",
    });
  });

  it("is named after the project limit and before the instance limits", () => {
    expect(check(1, { ...none, projectMonth: 0.01 })?.scope).toBe(
      "project_month",
    );
    expect(check(1, { ...none, instanceDay: 0.01 })?.scope).toBe(
      "account_month",
    );
  });

  it("starts anew with the next month", () => {
    expect(nextMonthStart(new Date("2026-12-31T23:00:00Z"))).toBe("2027-01-01");
  });
});

describe("account refusals", () => {
  const error = new SpendLimitReachedError(
    "account_month",
    1,
    0.9,
    0.2,
    "adhoc",
    "none",
    "2026-08-01",
  );

  it("carry the date for everyone and amounts only with full visibility", () => {
    for (const visibility of ["none", "project"] as const) {
      const shown = error.withVisibility(visibility);
      expect(shown.data).toEqual({
        code: "spend_limit_reached",
        scope: "account_month",
        resumesOn: "2026-08-01",
      });
      expect(shown.message).not.toMatch(/\d/);
    }
    expect(error.withVisibility("all").data).toMatchObject({
      limitUsd: 1,
      resumesOn: "2026-08-01",
    });
  });

  it("keep the date for an owner", async () => {
    const { forOwner } = await import("../owner-amounts");
    expect(forOwner(error, false)).toMatchObject({
      statusCode: 402,
      data: { scope: "account_month", resumesOn: "2026-08-01" },
    });
  });
});
