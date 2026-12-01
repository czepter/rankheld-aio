import { describe, expect, it } from "vitest";
import { searchTrendMetrics } from "./detail-trend";

const t = (key: string) => key;

describe("search trend metrics", () => {
  const metrics = searchTrendMetrics(
    t,
    [
      { date: "2026-01-01", clicks: 0, impressions: 0, position: 0 },
      { date: "2026-01-02", clicks: 1, impressions: 200, position: 3.5 },
    ],
    "subtitle",
  );
  const values = (key: string) =>
    metrics.find((m) => m.key === key)!.series[0]!.points.map((p) => p.value);

  it("draws clicks as bars and the rest as lines", () => {
    expect(metrics.map((m) => [m.key, m.kind])).toEqual([
      ["clicks", "bar"],
      ["impressions", "line"],
      ["ctr", "line"],
      ["position", "line"],
    ]);
  });

  it("has no position 0 and no click rate without impressions", () => {
    expect(values("position")).toEqual([null, 3.5]);
    expect(values("ctr")).toEqual([null, 0.5]);
    expect(values("clicks")).toEqual([0, 1]);
  });
});
