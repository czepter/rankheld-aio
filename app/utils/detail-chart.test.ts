import { describe, expect, it } from "vitest";
import {
  chartLatestValues,
  chartTableRows,
  hasChartValues,
  type DetailChartMetric,
} from "./detail-chart";

const metric: DetailChartMetric = {
  key: "position",
  label: "Position",
  title: "Position",
  kind: "line",
  series: [
    {
      key: "own",
      name: "eigen",
      color: "blue",
      points: [
        { date: "2026-01-01", value: 4 },
        { date: "2026-01-02", value: null },
      ],
    },
    {
      key: "rival",
      name: "fremd",
      color: "orange",
      points: [{ date: "2026-01-02", value: 2.5 }],
    },
  ],
};

describe("detail chart data", () => {
  it("shows the same values in the table, without inventing zeros", () => {
    expect(chartTableRows(metric)).toEqual([
      { date: "2026-01-02", values: [null, 2.5] },
      { date: "2026-01-01", values: [4, null] },
    ]);
  });

  it("names the newest value of each series", () => {
    expect(chartLatestValues(metric)).toEqual(["eigen 4", "fremd 2,5"]);
  });

  it("knows a metric without any value", () => {
    expect(hasChartValues(metric)).toBe(true);
    expect(
      hasChartValues({
        ...metric,
        series: [{ ...metric.series[0]!, points: [] }],
      }),
    ).toBe(false);
  });
});
