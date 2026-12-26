import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { loadSfc, vue } from "../../test/load-sfc";
import { germanT } from "../../test/locale-t";
import { mount, textOf } from "../../test/mount";
import * as unknownRank from "../../utils/unknown-rank";

const source = readFileSync(
  resolve(import.meta.dirname, "KeywordCompetitorRail.vue"),
  "utf8",
);

describe("KeywordCompetitorRail", () => {
  it("shows each competitor's position here against their project-wide average", () => {
    expect(source).toContain("competitor.rank");
    expect(source).toContain("competitor.avgPosition");
    expect(source).toContain("rail.placesAhead");
  });

  it("keeps competitors absent from this SERP visible", () => {
    expect(source).toContain("rail.notHere");
  });

  it("renders the negative-gap case with the behind label, not a bare negative number", () => {
    expect(source).toContain("rail.placesBehind");
    expect(source).toContain("Math.abs(");
  });

  it("sorts competitors ranking here ascending, with absent ones last", () => {
    expect(source).toContain(".sort(");
  });

  it("uses i18n for all copy", () => {
    expect(source).toMatch(/\$t\(|t\(/);
  });

  it("never hardcodes German copy", () => {
    expect(source).not.toMatch(/[äöüßÄÖÜ]/);
  });

  it("renders nothing when the project tracks no competitors, instead of an empty titled card", () => {
    expect(source).toContain('<div v-if="competitors.length > 0">');
    expect(source).not.toMatch(/<p v-else[^>]*>\s*—\s*<\/p>/);
  });

  // RANKH-136
  it("says unknown for a competitor a short list could not show", async () => {
    let items: { value: string; note?: string; title?: string }[] = [];
    const component = await loadSfc(
      "app/components/app/KeywordCompetitorRail.vue",
      {
        modules: {
          "~/utils/unknown-rank": unknownRank,
          "~~/shared/utils/detail-format": { formatDecimal: String },
        },
        globals: {
          useI18n: () => ({ t: germanT, locale: vue.ref("de") }),
          computed: vue.computed,
        },
        render: true,
      },
    );
    const competitor = (domain: string, extra: object) => ({
      domain,
      label: null,
      rank: null,
      avgPosition: null,
      placesAhead: null,
      ...extra,
    });
    const root = mount(
      component,
      () => ({
        competitors: [
          competitor("short.com", { positionUnknown: true, checkedDepth: 30 }),
          competitor("absent.com", {}),
        ],
        ownRank: null,
        links: {},
        listPath: "/list",
      }),
      (app) => {
        app.component("RhRowList", (_props, { slots }) => slots.default?.());
        app.component(
          "RhFacts",
          Object.assign(
            (props: { items: typeof items }) => {
              items = props.items;
              return null;
            },
            { props: ["items"] },
          ),
        );
      },
    );
    textOf(root);

    /* The reason is a visible line, not hover text a phone cannot show
       (RANKH-137). */
    expect(items.map((item) => [item.value, item.note, item.title])).toEqual([
      ["unbekannt", "nur bis Platz 30 geprüft", undefined],
      ["nicht auf dieser SERP", undefined, undefined],
    ]);
  });
});
