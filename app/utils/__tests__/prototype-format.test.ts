import { describe, expect, it } from "vitest";

import {
  formatTrendChange,
  metricChangeTone,
  mostExtremeTrendItems,
} from "../prototype-format";

describe("metricChangeTone", () => {
  it("marks negative traffic deltas as danger", () => {
    expect(metricChangeTone("-17,9 %")).toBe("danger");
  });

  it("marks positive traffic deltas as success", () => {
    expect(metricChangeTone("+0,3 pp")).toBe("success");
  });

  it("inverts the tone for average position deltas", () => {
    expect(metricChangeTone("-4,7", { lowerIsBetter: true })).toBe("success");
    expect(metricChangeTone("+4,7", { lowerIsBetter: true })).toBe("danger");
  });

  it("keeps zero and missing deltas neutral", () => {
    expect(metricChangeTone("0,0 %")).toBe("default");
    expect(metricChangeTone("—")).toBe("default");
  });
});

describe("mostExtremeTrendItems", () => {
  it("sorts positive and negative trends by absolute change", () => {
    const rows = [
      { label: "steady", change: 0 },
      { label: "small up", change: 1.5 },
      { label: "largest down", change: -8.1 },
      { label: "largest up", change: 5.1 },
      { label: "missing", change: null },
      { label: "not loaded", change: undefined },
    ];

    expect(mostExtremeTrendItems(rows, 3).map((row) => row.label)).toEqual([
      "largest down",
      "largest up",
      "small up",
    ]);
  });
});

describe("formatTrendChange", () => {
  it("uses German decimal commas for trend floats", () => {
    expect(formatTrendChange(1.5)).toBe("↑ +1,5");
    expect(formatTrendChange(-8.1)).toBe("↓ -8,1");
  });
});
