import { describe, expect, it } from "vitest";

import { missingSections } from "../missing-sections";

const h = (text: string, level: 1 | 2 | 3 = 2) => ({ level, text });

describe("missingSections", () => {
  const own = [h("Hochzeitsfotograf Jena", 1), h("Ablauf am Hochzeitstag")];

  it("needs both rivals when there are two", () => {
    const result = missingSections(own, [
      {
        slot: 1,
        outline: [h("Preise und Pakete"), h("Nur beim ersten"), h("Locations")],
      },
      { slot: 2, outline: [h("Locations in Jena"), h("Unsere Preise")] },
    ]);
    expect(result).toEqual([
      { text: "Preise und Pakete", rivalSlots: [1, 2] },
      { text: "Locations", rivalSlots: [1, 2] },
    ]);
  });

  it("takes a single rival", () => {
    expect(
      missingSections(own, [
        { slot: 2, outline: [h("Nur hier"), h("Und hier", 3)] },
      ]),
    ).toEqual([
      { text: "Nur hier", rivalSlots: [2] },
      { text: "Und hier", rivalSlots: [2] },
    ]);
  });

  it("skips what own already has, H1s and duplicates", () => {
    const result = missingSections(own, [
      {
        slot: 1,
        outline: [
          h("Hochzeitsfotograf Jena", 1),
          h("Ablauf des Hochzeitstages"),
          h("Preise"),
          h("Die Preise"),
        ],
      },
    ]);
    expect(result.map((s) => s.text)).toEqual(["Preise"]);
  });

  it("respects the limit and gives nothing without rivals", () => {
    const outline =
      "Kamera Objektiv Blitz Stativ Akku Speicherkarte Filter Tasche"
        .split(" ")
        .map((w) => h(w));
    expect(missingSections([], [{ slot: 1, outline }], 3)).toHaveLength(3);
    expect(missingSections(own, [])).toEqual([]);
  });

  it("does not let the own H1 stand in for a sibling section", () => {
    const keyword = "Hochzeitsfotograf Jena";
    const rivals = [
      { slot: 1 as const, outline: [h("Hochzeitsreportage in Jena")] },
      { slot: 2 as const, outline: [h("Hochzeitsreportage in Jena")] },
    ];
    expect(
      missingSections([h("Hochzeitsfotograf Jena", 1)], rivals, 12, keyword),
    ).toEqual([{ text: "Hochzeitsreportage in Jena", rivalSlots: [1, 2] }]);
  });

  it("ignores a rival heading that is only the keyword", () => {
    expect(
      missingSections(
        [h("Preise")],
        [{ slot: 1, outline: [h("Hochzeitsfotograf Jena")] }],
        12,
        "Hochzeitsfotograf Jena",
      ),
    ).toEqual([]);
  });
});
