import { describe, expect, it } from "vitest";

import { metricChangeTone } from "../prototype-format";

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
