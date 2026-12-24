import { afterEach, describe, expect, it, vi } from "vitest";

import type { TermRowDto } from "../../../shared/types/page-comparison";
import { signalsOf } from "../../../shared/utils/__helpers__/page-comparison";
import {
  comparison,
  mountSection,
  page,
} from "../../test/page-comparison-details";
import { click, settle } from "../../test/mount";

afterEach(() => vi.unstubAllGlobals());

const term = (name: string, over: Partial<TermRowDto> = {}): TermRowDto => ({
  term: name,
  counts: [5, 8, 3],
  per1000: [3, 6, 2],
  belowCutoff: [false, false, false],
  missingForOwn: false,
  ...over,
});

const pages = () =>
  [0, 1, 2].map((slot) =>
    page(slot, {
      signals: signalsOf({ terms: { wordsCutoff: 2, pairsCutoff: 3 } }),
    }),
  );

function cmp(
  words: TermRowDto[],
  pairs: TermRowDto[] = [],
  total = { words: words.length, pairs: pairs.length },
) {
  return comparison(pages(), {
    terms: { words, pairs, totalTerms: total },
  });
}

describe("AppPageComparisonTerms", () => {
  it("starts with single words per 1.000 and a footer with the totals", async () => {
    const { text } = await mountSection("PageComparisonTerms", {
      cmp: cmp([term("hochzeit", { per1000: [14, 17, 17] })], [], {
        words: 140,
        pairs: 3,
      }),
      loadAll: async () => {},
    });
    expect(text()).toContain("Worthäufigkeit");
    expect(text()).toContain("hochzeit");
    expect(text()).toContain("1 von 140 Begriffen");
    expect(text()).toContain("Alle zeigen");
    expect(text()).toContain("14");
  });

  it("switches to pairs and to counts", async () => {
    const { root, text } = await mountSection("PageComparisonTerms", {
      cmp: cmp(
        [term("hochzeit")],
        [term("freie trauung", { counts: [9, 9, 9], per1000: [1, 1, 1] })],
      ),
      loadAll: async () => {},
    });
    click(root, "Wortpaare");
    click(root, "Anzahl");
    await settle();
    expect(text()).toContain("freie trauung");
    expect(text()).not.toContain("hochzeit");
    expect(text()).toContain("9");
  });

  it("filters to the terms missing for the own page", async () => {
    const { root, text } = await mountSection("PageComparisonTerms", {
      cmp: cmp([term("hochzeit"), term("location", { missingForOwn: true })]),
      loadAll: async () => {},
    });
    click(root, "Fehlen bei dir");
    await settle();
    expect(text()).toContain("location");
    expect(text()).not.toContain("hochzeit");
    expect(text()).toContain("1 von 2 Begriffen");
  });

  it("shows the cutoff as < n in count mode and a dash in per-1000 mode", async () => {
    const words = [term("album", { belowCutoff: [false, true, false] })];
    const { root, text } = await mountSection("PageComparisonTerms", {
      cmp: cmp(words),
      loadAll: async () => {},
    });
    expect(text()).not.toContain("< 2");
    click(root, "Anzahl");
    await settle();
    expect(text()).toContain("< 2");
  });

  it("shows all loaded rows first and loads more only when terms are missing", async () => {
    const many = Array.from({ length: 15 }, (_, index) => term(`wort${index}`));
    const loadAll = vi.fn(async () => {});
    const complete = await mountSection("PageComparisonTerms", {
      cmp: cmp(many),
      loadAll,
    });
    expect(complete.text()).toContain("12 von 15 Begriffen");
    click(complete.root, "Alle zeigen");
    await settle();
    expect(complete.text()).toContain("15 von 15 Begriffen");
    expect(complete.text()).not.toContain("Alle zeigen");
    expect(loadAll).not.toHaveBeenCalled();

    const partial = await mountSection("PageComparisonTerms", {
      cmp: cmp(many, [], { words: 140, pairs: 0 }),
      loadAll,
    });
    click(partial.root, "Alle zeigen");
    await settle();
    expect(loadAll).toHaveBeenCalledTimes(1);
  });

  it("falls back to the loaded rows and says so when the full list fails", async () => {
    const many = Array.from({ length: 15 }, (_, index) => term(`wort${index}`));
    const loadAll = vi.fn(async () => {
      throw new Error("down");
    });
    const view = await mountSection("PageComparisonTerms", {
      cmp: cmp(many, [], { words: 140, pairs: 0 }),
      loadAll,
    });
    click(view.root, "Alle zeigen");
    await settle();
    expect(view.text()).toContain("Die Liste konnte nicht geladen werden");
    expect(view.text()).toContain("12 von 140 Begriffen");
    expect(view.text()).toContain("Alle zeigen");
  });
});
