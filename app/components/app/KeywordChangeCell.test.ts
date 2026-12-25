import { describe, expect, it } from "vitest";

import { keywordChangeSortValue, keywordView } from "~/utils/serp-section";
import * as tableSort from "~/utils/prototype-data-table-sort";
import * as prototypeFormat from "~/utils/prototype-format";
import * as rankMovement from "~~/shared/utils/rank-movement";
import {
  SCENARIO_KEYWORDS,
  scenarioMovement,
} from "~~/shared/utils/__fixtures__/rank-movement-scenario";

import { loadSfc, renderToString, vue } from "../../test/load-sfc";
import { englishT, germanT } from "../../test/locale-t";

// RANKH-137 point 17: the Δ column of the keyword list names both places of a
// keyword that left or entered the list, and the views "Gewinner" and
// "Verlierer" are ordered as the SERP overview lists them.

const text = (html: string) =>
  html
    .replace(/<!--.*?-->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

async function cell(locale: "de" | "en") {
  const RankDeltaCell = await loadSfc("app/components/app/RankDeltaCell.vue", {
    globals: { computed: vue.computed },
    modules: { "~/utils/prototype-format": prototypeFormat },
    render: true,
  });
  const Cell = await loadSfc("app/components/app/KeywordChangeCell.vue", {
    globals: {
      computed: vue.computed,
      useI18n: () => ({ t: locale === "de" ? germanT : englishT }),
    },
    modules: {
      vue,
      "~~/shared/utils/rank-movement": rankMovement,
    },
    render: true,
  });
  return (props: Record<string, unknown>) => {
    const app = vue.createSSRApp(Cell as never, props);
    app.component("AppRankDeltaCell", RankDeltaCell as never);
    return renderToString(app);
  };
}

const scenario = (name: string) => {
  const entry = SCENARIO_KEYWORDS.find((row) => row.keyword === name)!;
  return {
    change:
      entry.before !== null && entry.after !== null
        ? entry.before - entry.after
        : null,
    movement: scenarioMovement(entry),
  };
};

describe("KeywordChangeCell", () => {
  it.each([
    [
      "de",
      "Von Platz 4 aus den Top 30 gefallen",
      "Neu auf Platz 4, vorher nicht in den Top 30",
    ],
    [
      "en",
      "Dropped from position 4 out of the top 30",
      "New at position 4, not in the top 30 before",
    ],
  ] as const)(
    "names both places of a keyword that left or entered the list (%s)",
    async (locale, left, entered) => {
      const render = await cell(locale);

      const leftHtml = await render(scenario("zahnarzt jena"));
      expect(leftHtml).toContain('<span aria-hidden="true">4 → 30+</span>');
      expect(leftHtml).toContain(`<span class="sr-only">${left}</span>`);
      expect(leftHtml).toContain("text-destructive");

      const enteredHtml = await render(scenario("zahnarzt gera"));
      expect(enteredHtml).toContain('<span aria-hidden="true">30+ → 4</span>');
      expect(enteredHtml).toContain(`<span class="sr-only">${entered}</span>`);
      expect(enteredHtml).toContain("text-success");
    },
  );

  it("keeps the plain difference, and '—' for a first measurement or an unknown place", async () => {
    const render = await cell("de");
    /* RankDeltaCell, unchanged. */
    expect(text(await render(scenario("zahnarzt weimar")))).toBe("↓ -20");
    /* A first measurement and an unknown place have no movement and no change. */
    expect(text(await render({ change: null, movement: null }))).toBe("—");
  });
});

describe("keyword list views 'Gewinner' and 'Verlierer'", () => {
  const rows = SCENARIO_KEYWORDS.map((entry, index) => ({
    id: String(index),
    keyword: entry.keyword,
    position: entry.after,
    ...scenario(entry.keyword),
  }));

  /** The rows the real table draws on one page, two to a page. */
  async function page(viewKey: string, number: number) {
    const view = keywordView(viewKey, 30)!;
    const Table = await loadSfc("app/components/app/PrototypeDataTable.vue", {
      globals: {
        computed: vue.computed,
        ref: vue.ref,
        watch: vue.watch,
        resolveComponent: () => "a",
      },
      modules: { "~/utils/prototype-data-table-sort": tableSort },
      render: true,
    });
    const matching = rows.filter((row) =>
      view.matches({
        ...row,
        active: true,
        pending: false,
      } as never),
    );
    /* As the page: largest movement by the Δ column, the view's start sort. */
    const html = await renderToString(
      vue.createSSRApp(Table as never, {
        columns: [
          { key: "keyword", label: "Keyword" },
          { key: "position", label: "Position" },
          { key: "change", label: "Δ" },
        ],
        rows: matching,
        initialSort: view.initialSort,
        sortValueFor: (row: Record<string, unknown>, key: string) =>
          key === "change"
            ? keywordChangeSortValue(row as never)
            : key === "position"
              ? ((row.position as number | null) ?? 100_000)
              : undefined,
        pageSize: 2,
        page: number,
      }),
    );
    return [...html.matchAll(/zahnarzt [a-zäöü]+/g)].map((match) => match[0]);
  }

  it("lists the losses as the overview does, across the pages of the list", async () => {
    /* "4 → 30+" before "5 → 25", although 25 is the better position now. */
    expect([
      ...(await page("losers", 1)),
      ...(await page("losers", 2)),
    ]).toEqual(["zahnarzt jena", "zahnarzt weimar", "zahnarzt erfurt"]);
  });

  it("lists the gains by the Δ column too", async () => {
    expect(keywordView("winners", 30)!.initialSort).toEqual({
      columnKey: "change",
      direction: "desc",
    });
    expect(await page("winners", 1)).toEqual(["zahnarzt gera"]);
  });

  it("sorts 'left the list' by the places it lost at least", () => {
    expect(keywordChangeSortValue(scenario("zahnarzt jena"))).toBe(-27);
    expect(keywordChangeSortValue(scenario("zahnarzt weimar"))).toBe(-20);
    expect(keywordChangeSortValue(scenario("zahnarzt gera"))).toBe(27);
    expect(keywordChangeSortValue({ change: null, movement: null })).toBeNull();
  });

  it("keeps the other views sorted by position", () => {
    expect(keywordView("top10", 30)!.initialSort).toBeUndefined();
  });
});
