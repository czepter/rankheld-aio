import { describe, expect, it } from "vitest";

import {
  barCell,
  chipsCell,
  lightCell,
  naCell,
  NO_TONE,
  textCell,
  yesNoCell,
} from "../page-comparison-rows";

describe("page comparison cell helpers", () => {
  it("builds each kind with its slot and no tone by default", () => {
    expect(textCell(1, "42")).toEqual({
      slot: 1,
      kind: "text",
      text: "42",
      tone: NO_TONE,
      na: false,
    });
    expect(yesNoCell(0, true, "genau")).toMatchObject({
      kind: "yesno",
      yes: true,
      text: "genau",
    });
    expect(lightCell(2, "g", "1,8 s")).toMatchObject({
      kind: "light",
      light: "g",
    });
    expect(barCell(0, "9", 30)).toMatchObject({ kind: "bar", pct: 30 });
    expect(chipsCell(0, ["a"])).toMatchObject({ kind: "chips", chips: ["a"] });
  });

  it("keeps a given tone", () => {
    expect(textCell(0, "3", { best: false, bad: true }).tone.bad).toBe(true);
  });

  it("marks a missing figure with a dash", () => {
    expect(naCell(2)).toMatchObject({ slot: 2, text: "–", na: true });
  });
});
