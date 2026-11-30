import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { shiftIsoDay } from "./iso-day";
import {
  moverDetailWindow,
  overviewWindows,
  windowQuery,
} from "./overview-windows";

describe("overviewWindows", () => {
  const windows = overviewWindows("2026-11-29", "2026-11-27");

  it("ends the Search Console window on the newest data day", () => {
    expect(windows.gsc).toEqual({
      startDate: "2026-10-31",
      endDate: "2026-11-27",
      compare: "previous",
    });
  });

  it("falls back to today while there is no data day", () => {
    expect(overviewWindows("2026-11-29", null).gsc).toMatchObject({
      startDate: "2026-11-02",
      endDate: "2026-11-29",
    });
  });

  it("counts SERP, OnPage and chart windows back from today", () => {
    expect(windows.serp).toMatchObject({
      startDate: "2026-11-09",
      endDate: "2026-11-29",
    });
    expect(windows.onpage).toMatchObject({
      startDate: "2026-11-22",
      endDate: "2026-11-29",
    });
    expect(windows.board).toMatchObject({
      startDate: "2026-10-31",
      endDate: "2026-11-29",
    });
  });

  it("gives the movers both 7 day halves the server compares", () => {
    // server: recent is today-7 and later, the 7 before start at today-14.
    expect(windows.movers).toMatchObject({
      startDate: "2026-11-15",
      endDate: "2026-11-29",
    });
  });

  it("crosses month and year boundaries", () => {
    expect(overviewWindows("2027-01-03", null).onpage.startDate).toBe(
      "2026-12-27",
    );
  });

  it("serializes a window as a query string", () => {
    expect(windowQuery(windows.gsc)).toBe(
      "startDate=2026-10-31&endDate=2026-11-27&compare=previous",
    );
  });
});

describe("moverDetailWindow", () => {
  const today = "2026-11-29";
  const windows = overviewWindows(today, "2026-11-27");

  it.each(["serp", "onpage"] as const)(
    "opens a %s movement on a period that ends today",
    (source) => {
      expect(moverDetailWindow(source, windows).endDate).toBe(today);
    },
  );

  it("reaches back as far as the server looks for the two measurements", () => {
    const lookback = Number(
      /RECENT_RANKINGS_LOOKBACK_DAYS = (\d+)/.exec(
        readFileSync("server/repositories/serp-ranking.repo.ts", "utf8"),
      )?.[1],
    );

    expect(lookback).toBeGreaterThan(0);
    expect(moverDetailWindow("serp", windows).startDate).toBe(
      shiftIsoDay(today, -lookback),
    );
  });

  it("keeps the Search Console period for a Search Console movement", () => {
    expect(moverDetailWindow("gsc", windows)).toEqual(windows.gsc);
  });
});
