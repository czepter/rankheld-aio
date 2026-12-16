import { describe, expect, it } from "vitest";

import {
  headingsMatch,
  matchPaaQuestions,
  reduceForMatch,
  sameWord,
} from "../paa-match";

const h = (text: string, level = 2) => ({ level, text });

describe("reduceForMatch", () => {
  it("drops stop words and numbers and keeps words whole", () => {
    expect(reduceForMatch("Was kostet der Hochzeitsfotograf 2024?")).toEqual([
      "kostet",
      "hochzeitsfotograf",
    ]);
  });
});

describe("matchPaaQuestions", () => {
  it("matches an exact question", () => {
    const paa = matchPaaQuestions(
      ["Was kostet ein Fotograf?"],
      [h("Was kostet ein Fotograf?")],
    );
    expect(paa).toMatchObject({ total: 1, matched: 1 });
    expect(paa.questions[0]!.heading).toBe("Was kostet ein Fotograf?");
  });

  it("matches reordered words and ignores stop words", () => {
    expect(
      matchPaaQuestions(
        ["Wie lange dauert die Bearbeitung der Bilder?"],
        [h("Bearbeitung der Bilder: wie lange dauert das?")],
      ).matched,
    ).toBe(1);
  });

  it("matches a stemmed form", () => {
    expect(
      matchPaaQuestions(
        ["Was kosten Hochzeitsfotografen?"],
        [h("Was kostet ein Hochzeitsfotograf?")],
      ).matched,
    ).toBe(1);
  });

  it("uses each heading once", () => {
    const paa = matchPaaQuestions(
      ["Was kostet ein Fotograf?", "Was kostet der Fotograf?"],
      [h("Was kostet ein Fotograf?")],
    );
    expect(paa).toMatchObject({ total: 2, matched: 1 });
  });

  it("is empty without questions and counts duplicates once", () => {
    expect(matchPaaQuestions([], [h("x")])).toEqual({
      total: 0,
      matched: 0,
      questions: [],
    });
    expect(matchPaaQuestions(["Wo?", "wo?"], []).total).toBe(1);
  });

  it("rejects partial overlap below 0.6", () => {
    expect(
      headingsMatch(
        "Hochzeitsfotograf Jena Preise Pakete",
        "Preise für Autos kaufen günstig",
      ),
    ).toBe(false);
  });

  it("ignores a heading of level 5 or deeper", () => {
    expect(
      matchPaaQuestions(
        ["Was kostet ein Fotograf?"],
        [h("Was kostet ein Fotograf?", 5)],
      ).matched,
    ).toBe(0);
  });
});

describe("compounds and the keyword", () => {
  const keyword = "Hochzeitsfotograf Jena";

  it("keeps different compounds of one first part apart", () => {
    expect(sameWord("hochzeitsfotograf", "hochzeitsreportage")).toBe(false);
    expect(sameWord("hochzeitslocations", "hochzeitsreportage")).toBe(false);
    expect(sameWord("hochzeitsfotograf", "hochzeitsfotografen")).toBe(true);
    expect(sameWord("kosten", "kostet")).toBe(true);
    expect(sameWord("kosten", "kostenlos")).toBe(false);
  });

  it("does not count the H1 as an answered question", () => {
    const paa = matchPaaQuestions(
      ["Was kostet ein Hochzeitsfotograf in Jena?"],
      [h("Hochzeitsfotograf Jena", 1)],
      keyword,
    );
    expect(paa.matched).toBe(0);
  });

  it("does not match a heading made of the keyword to a question that holds it", () => {
    expect(
      headingsMatch(
        "Was kostet ein Hochzeitsfotograf in Jena?",
        "Hochzeitsfotograf Jena",
        keyword,
      ),
    ).toBe(false);
    expect(
      matchPaaQuestions(
        ["Was kostet ein Hochzeitsfotograf in Jena?"],
        [h("Hochzeitsfotograf Jena")],
        keyword,
      ).matched,
    ).toBe(0);
  });

  it("does not match a sibling compound heading", () => {
    expect(
      headingsMatch(
        "Was kostet ein Hochzeitsfotograf in Jena?",
        "Hochzeitslocations in Jena",
        keyword,
      ),
    ).toBe(false);
  });

  it("still matches on the words besides the keyword", () => {
    expect(
      matchPaaQuestions(
        ["Was kostet ein Hochzeitsfotograf in Jena?"],
        [h("Kosten für einen Hochzeitsfotografen")],
        keyword,
      ).matched,
    ).toBe(1);
  });
});
