import { describe, expect, it } from "vitest";

import { diagnoseTimeline, type SerpTimelineEntry } from "../serp-diagnosis";

const day = (n: number) => `2026-09-${String(n).padStart(2, "0")}`;

function ok(n: number, position: number | null): SerpTimelineEntry {
  return {
    date: day(n),
    status: "ok",
    position,
    depth_fetched: 50,
    depth_requested: 50,
    error_code: null,
    failed_pages: [],
  };
}

function partial(
  n: number,
  position: number | null,
  failedPages = [3],
): SerpTimelineEntry {
  return {
    date: day(n),
    status: "partial",
    position,
    depth_fetched: 20,
    depth_requested: 50,
    error_code: "timeout",
    failed_pages: failedPages,
  };
}

function failed(n: number): SerpTimelineEntry {
  return {
    date: day(n),
    status: "failed",
    position: null,
    depth_fetched: 0,
    depth_requested: 50,
    error_code: "unknown",
    failed_pages: [],
  };
}

describe("diagnoseTimeline", () => {
  // Acceptance criterion 4, first half.
  it("blames the measurement for a known failure day among stable ok days", () => {
    const result = diagnoseTimeline([
      ok(1, 32),
      ok(2, 31),
      partial(3, null),
      ok(4, 32),
      ok(5, 33),
    ]);
    expect(result.verdict).toBe("measurement_issue");
    expect(result.measurements).toMatchObject({ ok: 4, partial: 1 });
    expect(result.reasons[0]).toContain("1 von 1 Messungen mit Position null");
    expect(result.reasons[0]).toContain("failed_pages=[3]");
    expect(result.valid_position_series).toEqual([
      { date: day(1), position: 32 },
      { date: day(2), position: 31 },
      { date: day(4), position: 32 },
      { date: day(5), position: 33 },
    ]);
  });

  // Acceptance criterion 4, second half.
  it("reports serp_movement when complete measurements themselves swing", () => {
    expect(
      diagnoseTimeline([ok(1, 12), ok(2, 14), ok(3, 31), ok(4, 33)]).verdict,
    ).toBe("serp_movement");
  });

  it("treats a flip between ranked and not-ranked ok days as movement", () => {
    expect(diagnoseTimeline([ok(1, 12), ok(2, null), ok(3, 12)]).verdict).toBe(
      "serp_movement",
    );
  });

  it("is mixed when both happen", () => {
    expect(
      diagnoseTimeline([ok(1, 10), ok(2, 30), ok(3, 31), failed(4)]).verdict,
    ).toBe("mixed");
  });

  it("is insufficient with fewer than 3 complete measurements", () => {
    const result = diagnoseTimeline([ok(1, 10), ok(2, 11), failed(3)]);
    expect(result.verdict).toBe("insufficient_data");
    expect(result.reasons[0]).toContain("Nur 2");
  });

  it("never counts pre-diagnostics days as complete", () => {
    const legacy = (n: number): SerpTimelineEntry => ({
      date: day(n),
      status: "unknown_legacy",
      position: 20,
      depth_fetched: null,
      depth_requested: null,
      error_code: null,
      failed_pages: [],
    });
    const result = diagnoseTimeline([
      legacy(1),
      legacy(2),
      legacy(3),
      ok(4, 20),
    ]);
    expect(result.verdict).toBe("insufficient_data");
    expect(result.measurements.unknown_legacy).toBe(3);
  });

  it("is stable, not serp_movement, when nothing moved and nothing failed", () => {
    expect(diagnoseTimeline([ok(1, 5), ok(2, 5), ok(3, 6)]).verdict).toBe(
      "stable",
    );
  });

  it("ignores an incomplete day that still found the domain near its baseline", () => {
    expect(
      diagnoseTimeline([ok(1, 20), ok(2, 21), ok(3, 20), partial(4, 21)])
        .verdict,
    ).toBe("stable");
  });

  it("does not call failed days an artefact when the keyword never ranks", () => {
    expect(
      diagnoseTimeline([ok(1, null), ok(2, null), ok(3, null), failed(4)])
        .verdict,
    ).toBe("stable");
  });
});
