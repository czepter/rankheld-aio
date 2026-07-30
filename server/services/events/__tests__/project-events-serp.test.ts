import { describe, expect, it } from "vitest";
import { createSerpMeasurementCompleteEvent } from "../project-events";

describe("createSerpMeasurementCompleteEvent", () => {
  it("builds a typed event with the measured unit and date", () => {
    const event = createSerpMeasurementCompleteEvent(42, "2026-07-18");
    expect(event.type).toBe("serp-measurement-complete");
    expect(event.metadata).toEqual({
      serp_keyword_id: 42,
      date: "2026-07-18",
    });
  });
});
