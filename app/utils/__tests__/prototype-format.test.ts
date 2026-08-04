import { describe, expect, it } from "vitest";

import {
  displayProjectRelativeUrl,
  formatSignedNumber,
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

describe("formatSignedNumber", () => {
  it("signs positive and negative values the same as formatTrendChange, without the arrow", () => {
    expect(formatSignedNumber(1.5)).toBe("+1,5");
    expect(formatSignedNumber(-8.1)).toBe("-8,1");
  });

  it("keeps zero and missing values bare", () => {
    expect(formatSignedNumber(0)).toBe("0");
    expect(formatSignedNumber(null)).toBe("—");
  });
});

describe("displayProjectRelativeUrl", () => {
  it("trims the project base domain from same-domain absolute URLs", () => {
    expect(
      displayProjectRelativeUrl(
        "https://50mm-freunde.de/familiengeschichten/",
        "https://www.50mm-freunde.de/",
      ),
    ).toBe("/familiengeschichten/");
  });

  it("keeps the host for URLs outside the project base domain", () => {
    expect(
      displayProjectRelativeUrl(
        "https://blog.50mm-freunde.de/familiengeschichten/",
        "https://50mm-freunde.de/",
      ),
    ).toBe("blog.50mm-freunde.de/familiengeschichten/");
  });
});
