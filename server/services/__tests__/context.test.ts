import { describe, expect, it } from "vitest";

import { asSystem, isSystemContext } from "#server/services/context";

import type { SystemContext } from "#server/services/context";

describe("isSystemContext", () => {
  it.each([
    ["null", null],
    ["undefined", undefined],
    ["empty string", ""],
    ["empty object", {}],
    ["object with a reason but no brand", { reason: "x" }],
  ])("returns false for %s", (_label, value) => {
    expect(isSystemContext(value)).toBe(false);
  });

  it("returns true for a value produced by asSystem, and reason round-trips", () => {
    const ctx = asSystem("x");
    expect(isSystemContext(ctx)).toBe(true);
    expect(ctx.reason).toBe("x");
  });

  it("does not survive JSON serialization (cannot cross a BullMQ job payload)", () => {
    const ctx = asSystem("x");
    const roundTripped = JSON.parse(JSON.stringify(ctx));
    expect(isSystemContext(roundTripped)).toBe(false);
  });

  it("rejects a structurally identical object literal at compile time", () => {
    // @ts-expect-error - a plain object literal lacks the unique-symbol
    // brand and cannot satisfy SystemContext without going through
    // asSystem(); if this stops erroring, the branding has broken.
    const fake: SystemContext = { reason: "x" };
    expect(isSystemContext(fake)).toBe(false);
  });
});
