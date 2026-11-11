import { describe, expect, it } from "vitest";

import {
  BE_SURE_DEADLINE_MS,
  BE_SURE_GAP_MS,
  BE_SURE_LAST_DISPATCH_MS,
  BE_SURE_MAX_CHAIN_MS,
  BE_SURE_MAX_QUERIES,
  BE_SURE_TICK_CRON,
  BE_SURE_TICK_MS,
  BE_SURE_TOLERANCE,
  isSerpMeasureMode,
} from "../serp-measure-mode";

describe("measure mode values", () => {
  it("recognises exactly the two modes", () => {
    expect(isSerpMeasureMode("once")).toBe(true);
    expect(isSerpMeasureMode("be_sure")).toBe(true);
    expect(isSerpMeasureMode("twice")).toBe(false);
    expect(isSerpMeasureMode(undefined)).toBe(false);
  });

  it("states the agreed chain values", () => {
    expect(BE_SURE_GAP_MS).toBe(20 * 60_000);
    expect(BE_SURE_MAX_CHAIN_MS).toBe(120 * 60_000);
    expect(BE_SURE_TICK_MS).toBe(5 * 60_000);
    expect(BE_SURE_TOLERANCE).toBe(2);
    expect(BE_SURE_MAX_QUERIES).toBe(3);
  });

  it("derives the cron from the tick so the interval exists once", () => {
    expect(BE_SURE_TICK_CRON).toBe("*/5 * * * *");
  });

  it("keeps the closing tick inside the two hours", () => {
    expect(BE_SURE_DEADLINE_MS + BE_SURE_TICK_MS).toBe(BE_SURE_MAX_CHAIN_MS);
    expect(BE_SURE_LAST_DISPATCH_MS).toBeLessThan(BE_SURE_DEADLINE_MS);
  });
});
