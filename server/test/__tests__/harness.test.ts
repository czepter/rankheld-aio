import { describe, expect, it } from "vitest";

import { assertTestDatabase } from "#server/test/harness";

describe("assertTestDatabase", () => {
  it("throws for a sibling project's dev database", () => {
    expect(() => assertTestDatabase("rankheld_d4s")).toThrow(
      /Refusing to truncate database "rankheld_d4s"/,
    );
  });

  it("throws for this project's own dev database", () => {
    expect(() => assertTestDatabase("rankheld_aio")).toThrow(
      /Refusing to truncate database "rankheld_aio"/,
    );
  });

  it("does not throw for a database ending in _test", () => {
    expect(() => assertTestDatabase("rankheld_aio_test")).not.toThrow();
  });
});
