import { describe, expect, it } from "vitest";

import {
  CELL_TIE_THRESHOLD,
  classifyCompetitorCell,
  competitorGapScore,
  detectLeadChange,
  shouldDownsampleToWeeks,
  UNRANKED_POSITION,
  weekStartIso,
} from "../competitor-board";

describe("classifyCompetitorCell", () => {
  it("calls a gap of exactly the threshold a tie", () => {
    expect(CELL_TIE_THRESHOLD).toBe(2);
    expect(classifyCompetitorCell(4, 6)).toBe("tie");
    expect(classifyCompetitorCell(6, 4)).toBe("tie");
  });

  it("calls one place past the threshold a win or a loss", () => {
    expect(classifyCompetitorCell(4, 7)).toBe("ahead");
    expect(classifyCompetitorCell(7, 4)).toBe("behind");
  });

  it("treats an unranked own domain as behind any placed competitor", () => {
    expect(classifyCompetitorCell(null, 100)).toBe("behind");
    expect(classifyCompetitorCell(null, 1)).toBe("behind");
  });

  it("treats an unranked competitor as behind when the project ranks", () => {
    expect(classifyCompetitorCell(100, null)).toBe("ahead");
  });

  it("leaves a cell unmarked when neither side ranks", () => {
    expect(classifyCompetitorCell(null, null)).toBe("absent");
  });
});

describe("competitorGapScore", () => {
  it("counts only the competitors that are ahead", () => {
    // own 10; competitors at 2 (gap 8) and 30 (no gap). volume 0 -> weight log10(10) = 1
    expect(competitorGapScore(10, [2, 30], 0)).toBe(8);
  });

  it("weights the gap by search volume", () => {
    // log10(990 + 10) = 3
    expect(competitorGapScore(10, [2], 990)).toBe(24);
  });

  it("uses weight 1 when volume is unknown rather than dropping the keyword", () => {
    expect(competitorGapScore(10, [2], null)).toBe(8);
  });

  it("scores an unranked own domain against ranked competitors highest", () => {
    const unranked = competitorGapScore(null, [1], 0);
    const ranked = competitorGapScore(50, [1], 0);
    expect(UNRANKED_POSITION).toBe(101);
    expect(unranked).toBe(100);
    expect(unranked).toBeGreaterThan(ranked);
  });

  it("scores unranked competitors as no gap at all", () => {
    expect(competitorGapScore(10, [null, null], 0)).toBe(0);
  });
});

describe("weekStartIso", () => {
  it("snaps any day to that week's Monday", () => {
    expect(weekStartIso("2026-08-06")).toBe("2026-08-03"); // Thursday -> Monday
    expect(weekStartIso("2026-08-03")).toBe("2026-08-03"); // Monday stays
    expect(weekStartIso("2026-08-09")).toBe("2026-08-03"); // Sunday -> same Monday
  });

  it("crosses a month boundary", () => {
    expect(weekStartIso("2026-08-01")).toBe("2026-07-27");
  });
});

describe("shouldDownsampleToWeeks", () => {
  it("keeps daily points for a window of exactly 90 days", () => {
    expect(shouldDownsampleToWeeks("2026-05-09", "2026-08-07")).toBe(false);
  });

  it("downsamples once the window is longer than 90 days", () => {
    expect(shouldDownsampleToWeeks("2026-05-08", "2026-08-07")).toBe(true);
  });
});

describe("detectLeadChange", () => {
  it("reports a lead taken from the rival", () => {
    expect(detectLeadChange("behind", "ahead")).toBe("gained");
  });

  it("reports a lead lost to the rival", () => {
    expect(detectLeadChange("ahead", "behind")).toBe("lost");
  });

  it("ignores a tie on either side, since neither side led", () => {
    expect(detectLeadChange("tie", "ahead")).toBeNull();
    expect(detectLeadChange("ahead", "tie")).toBeNull();
    expect(detectLeadChange("tie", "tie")).toBeNull();
  });

  it("ignores absence on either side", () => {
    expect(detectLeadChange("absent", "ahead")).toBeNull();
    expect(detectLeadChange("ahead", "absent")).toBeNull();
  });

  it("reports nothing when the state did not change", () => {
    expect(detectLeadChange("ahead", "ahead")).toBeNull();
    expect(detectLeadChange("behind", "behind")).toBeNull();
  });
});
