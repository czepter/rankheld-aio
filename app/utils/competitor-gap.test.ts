import { describe, expect, it } from "vitest";
import {
  countTop10,
  duelRows,
  gapBar,
  maxPlaceDistance,
} from "./competitor-gap";

const row = (own: number | null, rival: number | null) => ({
  own: { position: own },
  rival: { position: rival },
});

describe("duel table", () => {
  const rows = [row(17, 4), row(5, 11), row(3, 4), row(null, 9), row(2, null)];

  it("keeps only keywords on which somebody ranks", () => {
    expect(duelRows([...rows, row(null, null)])).toHaveLength(5);
  });

  it("scales the bar by the largest distance between real positions", () => {
    expect(maxPlaceDistance(rows)).toBe(13);
    expect(gapBar(row(17, 4), 13)).toMatchObject({
      side: "left",
      width: 100,
      places: -13,
    });
    const ahead = gapBar(row(5, 11), 13);
    expect(ahead.side).toBe("right");
    expect(ahead.width).toBeCloseTo(46.15, 1);
  });

  it("draws no bar for a level duel (±2)", () => {
    expect(gapBar(row(3, 4), 13)).toMatchObject({ side: null, state: "tie" });
  });

  it("invents no distance where only one side ranks", () => {
    expect(gapBar(row(null, 9), 13)).toMatchObject({
      side: "left",
      width: 100,
      places: null,
    });
    expect(gapBar(row(2, null), 13)).toMatchObject({ side: "right" });
  });

  it("counts the top 10 of each side", () => {
    expect(countTop10(rows)).toEqual({ own: 3, rival: 3 });
  });
});
