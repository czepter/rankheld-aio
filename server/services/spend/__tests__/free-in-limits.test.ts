import { describe, expect, it, vi } from "vitest";

import type { AccountStanding } from "../account-spend";

// Arithmetic only; the loaders that read the database are not under test here.
vi.mock("#server/db", () => ({ db: {} }));

const { freeInLimits } = await import("../project-spend");

const account = (freeUsd: number): AccountStanding => ({
  limitUsd: 5,
  spentUsd: 5 - freeUsd,
  remainingPlannedUsd: 0,
  freeUsd,
  monthPlanUsd: 0,
});

describe("freeInLimits", () => {
  it.each([
    ["the project leaves less", 2, 0.5, 3, 1.5, "project"],
    ["both leave the same", 2, 0.5, 1.5, 1.5, "project"],
    ["the account leaves less", 2, 0, 1, 1, "account"],
    ["the account is used up", 2, 0, 0, 0, "account"],
    ["both are used up", 2, 2, 0, 0, "project"],
    ["the project is over its limit", 1, 1.5, 3, 0, "project"],
  ] as const)("%s", (_, limit, spent, free, freeUsd, name) => {
    expect(freeInLimits(limit, spent, account(free))).toEqual({
      freeUsd,
      limit: name,
    });
  });

  /* RANKH-135: both limits are already broken into. */
  it("is the rest of the cap when both limits are partly used and the cap leaves less", () => {
    // Project: 2 $ limit, 0.5 $ spent, 1.5 $ left. Cap: 5 $, 4 $ spent, 1 $ left.
    expect(freeInLimits(2, 0.5, account(1))).toEqual({
      freeUsd: 1,
      limit: "account",
    });
  });

  it("counts the planned rankings against the cap, not against the project", () => {
    // Cap 5 $: 3 $ spent and 1 $ still planned leave 1 $. Project: 1.5 $ left.
    const planned: AccountStanding = {
      limitUsd: 5,
      spentUsd: 3,
      remainingPlannedUsd: 1,
      freeUsd: 1,
      monthPlanUsd: 2,
    };
    expect(freeInLimits(2, 0.5, planned)).toEqual({
      freeUsd: 1,
      limit: "account",
    });
  });

  it("is the rest of the project when both limits are partly used and the project leaves less", () => {
    // Project: 2 $ limit, 1.5 $ spent, 0.5 $ left. Cap: 5 $, 3 $ spent, 2 $ left.
    expect(freeInLimits(2, 1.5, account(2))).toEqual({
      freeUsd: 0.5,
      limit: "project",
    });
  });

  it("takes the only limit that is set", () => {
    expect(freeInLimits(2, 0.5, null)).toEqual({
      freeUsd: 1.5,
      limit: "project",
    });
    expect(freeInLimits(null, 0.5, account(1))).toEqual({
      freeUsd: 1,
      limit: "account",
    });
  });

  it("is nothing without a limit", () => {
    expect(freeInLimits(null, 3, null)).toEqual({
      freeUsd: null,
      limit: null,
    });
  });

  it("does not let a rounding tail decide which limit holds", () => {
    expect(freeInLimits(0.3, 0.1, account(0.2 - 1e-12)).limit).toBe("project");
  });
});
