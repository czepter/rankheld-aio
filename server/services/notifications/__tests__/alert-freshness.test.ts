import { describe, expect, it } from "vitest";

import {
  ALERT_SETTLE_MS,
  decideAlertComparison,
  type AlertFreshnessInput,
  type AlertRow,
} from "#server/services/notifications/alert-freshness";

// A measurement is the stored result of a unit for one day; one row here is
// one measured day of the tracking's unit, newest first.

const RUN = new Date("2026-11-10T06:15:00.000Z");

const row = (
  date: string,
  over: Partial<Omit<AlertRow, "date">> = {},
): AlertRow => ({
  date,
  fetchedAt: new Date(`${date}T04:00:00.000Z`),
  eligible: true,
  ...over,
});

const input = (
  over: Partial<AlertFreshnessInput<AlertRow>>,
): AlertFreshnessInput<AlertRow> => ({
  rowsNewestFirst: [],
  marker: null,
  active: true,
  activatedAt: new Date("2026-01-01T00:00:00.000Z"),
  unitBusy: false,
  now: RUN,
  ...over,
});

describe("ALERT_SETTLE_MS", () => {
  it("is the longest default retry backoff plus five minutes", () => {
    expect(ALERT_SETTLE_MS).toBe(15 * 60 * 1000);
  });
});

describe("decideAlertComparison", () => {
  it("waits while a query of the unit is still out", () => {
    const decision = decideAlertComparison(
      input({
        rowsNewestFirst: [row("2026-11-10"), row("2026-11-09")],
        marker: "2026-11-09",
        unitBusy: true,
      }),
    );
    expect(decision).toEqual({ kind: "wait" });
  });

  it("waits while the newest measurement may still be overwritten by a retry or recheck", () => {
    const decision = decideAlertComparison(
      input({
        rowsNewestFirst: [
          row("2026-11-10", {
            fetchedAt: new Date(RUN.getTime() - ALERT_SETTLE_MS + 1000),
          }),
          row("2026-11-09"),
        ],
        marker: "2026-11-09",
      }),
    );
    expect(decision).toEqual({ kind: "wait" });
  });

  it("counts a measurement as settled exactly ALERT_SETTLE_MS after its last write", () => {
    const decision = decideAlertComparison(
      input({
        rowsNewestFirst: [
          row("2026-11-10", {
            fetchedAt: new Date(RUN.getTime() - ALERT_SETTLE_MS),
          }),
          row("2026-11-09"),
        ],
        marker: "2026-11-09",
      }),
    );
    expect(decision.kind).toBe("evaluate");
  });

  it("ignores a recent overwrite of a day the marker already covers", () => {
    // A late task landing on an evaluated day: no second alert, and no reason
    // to hold anything back either.
    const decision = decideAlertComparison(
      input({
        rowsNewestFirst: [
          row("2026-11-09", { fetchedAt: new Date(RUN.getTime() - 60_000) }),
        ],
        marker: "2026-11-09",
      }),
    );
    expect(decision).toEqual({ kind: "none" });
  });

  it("does nothing when no measurement is newer than the marker (weekly unit between measurements)", () => {
    const decision = decideAlertComparison(
      input({
        rowsNewestFirst: [row("2026-11-02"), row("2026-10-25")],
        marker: "2026-11-02",
      }),
    );
    expect(decision).toEqual({ kind: "none" });
  });

  it("compares the newest measurement with the one before it", () => {
    const decision = decideAlertComparison(
      input({
        rowsNewestFirst: [row("2026-11-10"), row("2026-11-09")],
        marker: "2026-11-09",
      }),
    );
    expect(decision).toMatchObject({
      kind: "evaluate",
      current: { date: "2026-11-10" },
      baseline: { date: "2026-11-09" },
      through: "2026-11-10",
    });
  });

  it("evaluates a chain that closed after yesterday's run exactly once, on the next run", () => {
    const first = decideAlertComparison(
      input({
        rowsNewestFirst: [row("2026-11-09"), row("2026-11-08")],
        marker: "2026-11-08",
      }),
    );
    expect(first).toMatchObject({
      kind: "evaluate",
      current: { date: "2026-11-09" },
      through: "2026-11-09",
    });

    const next = decideAlertComparison(
      input({
        rowsNewestFirst: [row("2026-11-09"), row("2026-11-08")],
        marker: "2026-11-09",
        now: new Date("2026-11-11T06:15:00.000Z"),
      }),
    );
    expect(next).toEqual({ kind: "none" });
  });

  it("compares with the last evaluated state after missed runs, not with a day nobody was told about", () => {
    const decision = decideAlertComparison(
      input({
        rowsNewestFirst: [
          row("2026-11-10"),
          row("2026-11-08"),
          row("2026-11-05"),
          row("2026-11-01"),
        ],
        marker: "2026-11-05",
      }),
    );
    expect(decision).toMatchObject({
      kind: "evaluate",
      current: { date: "2026-11-10" },
      baseline: { date: "2026-11-05" },
    });
  });

  it("evaluates without a baseline when nothing the marker covers is in the window", () => {
    const decision = decideAlertComparison(
      input({
        rowsNewestFirst: [row("2026-11-10")],
        marker: "2026-07-01",
      }),
    );
    expect(decision).toMatchObject({ kind: "evaluate", baseline: null });
  });

  it("skips a partial measurement and takes the newest eligible one", () => {
    const decision = decideAlertComparison(
      input({
        rowsNewestFirst: [
          row("2026-11-10", { eligible: false }),
          row("2026-11-09"),
          row("2026-11-08"),
        ],
        marker: "2026-11-08",
      }),
    );
    expect(decision).toMatchObject({
      kind: "evaluate",
      current: { date: "2026-11-09" },
      baseline: { date: "2026-11-08" },
      through: "2026-11-09",
    });
  });

  it("raises nothing for a partial measurement of the day (failed and empty write no row at all)", () => {
    const decision = decideAlertComparison(
      input({
        rowsNewestFirst: [
          row("2026-11-10", { eligible: false }),
          row("2026-11-09"),
        ],
        marker: "2026-11-09",
      }),
    );
    expect(decision).toEqual({ kind: "none" });
  });

  it("never compares against a partial baseline", () => {
    const decision = decideAlertComparison(
      input({
        rowsNewestFirst: [
          row("2026-11-10"),
          row("2026-11-09", { eligible: false }),
          row("2026-11-08"),
        ],
        marker: "2026-11-09",
      }),
    );
    expect(decision).toMatchObject({
      kind: "evaluate",
      baseline: { date: "2026-11-08" },
    });
  });

  describe("marker NULL (first run after the deploy, new tracking)", () => {
    it("evaluates a measurement of the run's UTC day for a tracking active before that day", () => {
      const decision = decideAlertComparison(
        input({ rowsNewestFirst: [row("2026-11-10"), row("2026-11-03")] }),
      );
      expect(decision).toMatchObject({
        kind: "evaluate",
        current: { date: "2026-11-10" },
        baseline: { date: "2026-11-03" },
        through: "2026-11-10",
      });
    });

    it("takes an older measurement over silently instead of mailing an old pair", () => {
      const decision = decideAlertComparison(
        input({ rowsNewestFirst: [row("2026-11-03"), row("2026-10-26")] }),
      );
      expect(decision).toEqual({ kind: "silent", through: "2026-11-03" });
    });

    it("takes the first measurement of a tracking added (or reactivated) that day over silently", () => {
      const decision = decideAlertComparison(
        input({
          rowsNewestFirst: [row("2026-11-10"), row("2026-11-03")],
          activatedAt: new Date("2026-11-10T01:00:00.000Z"),
        }),
      );
      expect(decision).toEqual({ kind: "silent", through: "2026-11-10" });
    });

    it("does nothing for a tracking with no measurement yet", () => {
      expect(decideAlertComparison(input({}))).toEqual({ kind: "none" });
    });
  });

  it("moves a paused tracking's marker silently, so the reactivation sums nothing up", () => {
    const decision = decideAlertComparison(
      input({
        rowsNewestFirst: [row("2026-11-10"), row("2026-11-09")],
        marker: "2026-11-09",
        active: false,
      }),
    );
    expect(decision).toEqual({ kind: "silent", through: "2026-11-10" });
  });
});
