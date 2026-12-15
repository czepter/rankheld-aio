import { describe, expect, it } from "vitest";

import { per1000, TERM_HARD_LIMIT, termFrequency } from "../term-frequency";

describe("termFrequency", () => {
  it("lower-cases, folds umlauts as letters and drops stop words and short tokens", () => {
    const t = termFrequency(
      "Äpfel und BIRNEN, Äpfel und birnen. Der Apfel ist ok, ok.",
      11,
    );
    expect(t.words).toEqual([
      ["birnen", 2],
      ["äpfel", 2],
    ]);
    expect(t.pairs).toEqual([]);
  });

  it("drops numbers", () => {
    const t = termFrequency("preis 2024 preis 2024 paket paket", 6);
    expect(t.words.map(([w]) => w)).toEqual(["paket", "preis"]);
  });

  it("breaks pairs at a removed word", () => {
    const t = termFrequency(
      "blaue stunde und goldene stunde blaue stunde und goldene stunde",
      10,
    );
    expect(t.pairs).toEqual([
      ["blaue stunde", 2],
      ["goldene stunde", 2],
    ]);
  });

  it("drops words and pairs seen once", () => {
    const t = termFrequency("alpha beta gamma delta", 4);
    expect(t.words).toEqual([]);
    expect(t.pairs).toEqual([]);
    expect(t.wordsCutoff).toBe(2);
  });

  it("sorts count descending, then by code unit", () => {
    const t = termFrequency(
      "zebra zebra apfel apfel ärger ärger birne birne birne",
      9,
    );
    expect(t.words.map(([w]) => w)).toEqual([
      "birne",
      "apfel",
      "zebra",
      "ärger",
    ]);
  });

  it("keeps a hard bound and reports the cutoff", () => {
    const tokens: string[] = [];
    for (let i = 0; i < TERM_HARD_LIMIT + 10; i += 1) {
      const word = `wort${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + (Math.floor(i / 26) % 26))}${String.fromCharCode(97 + Math.floor(i / 676))}`;
      tokens.push(word, word);
    }
    const t = termFrequency(tokens.join(" "), tokens.length);
    expect(t.words).toHaveLength(TERM_HARD_LIMIT);
    expect(t.wordsCutoff).toBe(3);
  });

  it("stores the word total as given", () => {
    expect(termFrequency("", 42).wordTotal).toBe(42);
  });
});

describe("per1000", () => {
  it("rounds and guards zero", () => {
    expect(per1000(3, 200)).toBe(15);
    expect(per1000(1, 3)).toBe(333);
    expect(per1000(5, 0)).toBe(0);
  });
});
