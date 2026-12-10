import { describe, expect, it } from "vitest";
import {
  chartNeedsMetricSwitch,
  kpiPickClass,
  linkKpisToChart,
} from "./kpi-select";
import type { RhKpiItem } from "./rh-types";

const item = (key: string): RhKpiItem => ({ key, label: key, value: "1" });

describe("linkKpisToChart", () => {
  it("ties a tile to the chart metric of its key and leaves the rest static", () => {
    const linked = linkKpisToChart(
      [item("clicks"), item("ctr"), item("pages")],
      ["clicks", "impressions"],
    );

    expect(linked.map((tile) => tile.metric)).toEqual([
      "clicks",
      undefined,
      undefined,
    ]);
  });

  it("does not change the items it is given", () => {
    const original = item("clicks");
    linkKpisToChart([original], ["clicks"]);

    expect(original.metric).toBeUndefined();
  });
});

describe("chartNeedsMetricSwitch", () => {
  const tiles = linkKpisToChart(
    [item("clicks"), item("impressions")],
    ["clicks", "impressions"],
  );

  it("hides the switch when every chart metric has a tile", () => {
    expect(chartNeedsMetricSwitch(["clicks", "impressions"], tiles)).toBe(
      false,
    );
  });

  it("keeps the switch while a chart metric has no tile", () => {
    expect(
      chartNeedsMetricSwitch(["clicks", "impressions", "serpMovement"], tiles),
    ).toBe(true);
  });

  it("keeps the switch when there are no tiles", () => {
    expect(chartNeedsMetricSwitch(["clicks"], [])).toBe(true);
  });
});

describe("kpiPickClass", () => {
  it("styles nothing on a static tile", () => {
    expect(kpiPickClass(false)).toBe("");
  });

  it("makes a pickable tile the hover group and the button's frame", () => {
    expect(kpiPickClass(true)).toBe("group relative");
  });
});
