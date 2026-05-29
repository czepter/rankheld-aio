import { describe, it, expect } from "vitest";

describe("cwv-scheduled processor", () => {
  it("should be importable", async () => {
    const { processCwvScheduled } = await import("./cwv-scheduled");
    expect(processCwvScheduled).toBeDefined();
  });
});
