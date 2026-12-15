import { describe, expect, it } from "vitest";

import { englishT, germanT } from "../test/locale-t";
import { DONE_TILE, measureKpis } from "./measure-tiles";

const counts = { planned: 3, inProgress: 1, suggested: 1, active: 5, done: 2 };

describe("measureKpis", () => {
  it("has the five tiles of the board", () => {
    const tiles = measureKpis(germanT, counts, { percent: 9 });
    expect(tiles.map((tile) => [tile.label, tile.value])).toEqual([
      ["Offen", "3"],
      ["In Arbeit", "1"],
      ["Vorgeschlagen", "1"],
      ["Erledigt", "2"],
      ["Wirkung", "+9 %"],
    ]);
    expect(tiles[3]!.note).toBe("letzte 90 Tage");
    expect(tiles[4]!.note).toBe("Klicks, 14 Tage danach");
  });

  it("lets only Erledigt open something, under a name that fits", () => {
    const tiles = measureKpis(germanT, counts, null);
    expect(tiles.filter((tile) => tile.metric).map((tile) => tile.key)).toEqual(
      [DONE_TILE],
    );
    expect(tiles.find((tile) => tile.metric)!.selectLabel).toBe(
      "Erledigte Maßnahmen zeigen",
    );
  });

  it("has nothing to open without a finished measure", () => {
    const tiles = measureKpis(germanT, counts, null, "de", false);
    expect(tiles.some((tile) => tile.metric || tile.selectLabel)).toBe(false);
  });

  it("shows a dash for the effect without a basis", () => {
    expect(measureKpis(germanT, counts, null)[4]!.value).toBe("–");
  });

  it("is English in English", () => {
    const tiles = measureKpis(englishT, counts, { percent: -4 }, "en");
    expect(tiles.map((tile) => tile.label)).toEqual([
      "Open",
      "In progress",
      "Suggested",
      "Done",
      "Effect",
    ]);
    expect(tiles[4]!.value).toBe("−4%");
  });
});
