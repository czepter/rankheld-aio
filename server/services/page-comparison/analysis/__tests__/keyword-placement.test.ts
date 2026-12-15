import { describe, expect, it } from "vitest";

import {
  bestMatchLevel,
  keywordDensity,
  keywordHits,
  keywordInFirstWords,
  keywordInHeading,
} from "../keyword-placement";

describe("hits, density and early placement", () => {
  it("counts the phrase in the main text", () => {
    expect(
      keywordHits("Fotograf Jena und noch ein Fotograf Jena", "fotograf jena"),
    ).toBe(2);
    expect(keywordHits("nichts", "fotograf jena")).toBe(0);
  });

  it("computes hits times keyword words over main words", () => {
    expect(keywordDensity(3, "fotograf jena", 200)).toBe(0.03);
    expect(keywordDensity(1, "fotograf", 300)).toBe(0.0033);
    expect(keywordDensity(2, "", 100)).toBe(0);
    expect(keywordDensity(2, "fotograf", 0)).toBe(0);
  });

  it("looks at the first 100 words only", () => {
    const filler = (n: number) =>
      Array.from({ length: n }, () => "wort").join(" ");
    expect(keywordInFirstWords(`${filler(99)} fotograf`, "fotograf")).toBe(
      true,
    );
    expect(keywordInFirstWords(`${filler(100)} fotograf`, "fotograf")).toBe(
      false,
    );
    expect(keywordInFirstWords("", "fotograf")).toBe(false);
  });

  it("rates the best H1 and ignores other levels", () => {
    expect(
      keywordInHeading([{ level: 2, text: "Fotograf" }], "fotograf"),
    ).toBeNull();
    expect(
      keywordInHeading(
        [
          { level: 1, text: "Etwas anderes" },
          { level: 1, text: "Der Fotograf" },
        ],
        "fotograf",
      ),
    ).toBe("exact");
  });

  it("picks the strongest level", () => {
    expect(bestMatchLevel([null, "partial", "all_words"])).toBe("all_words");
    expect(bestMatchLevel([null])).toBeNull();
  });
});
