import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as rhDelta from "~~/shared/utils/rh-delta";
import { loadSfc, renderToString, vue } from "../../test/load-sfc";

async function render(props: Record<string, unknown>) {
  const row = await loadSfc("app/components/rh/RhRow.vue", {
    modules: { "~~/shared/utils/rh-delta": rhDelta },
    globals: { resolveComponent: vue.resolveComponent, computed: vue.computed },
    render: true,
  });
  const app = vue.createSSRApp({ render: () => vue.h(row, props) });
  return renderToString(app);
}

/** The classes of the span that holds `text`. */
const classesOf = (html: string, text: string) =>
  (
    new RegExp(`<span class="([^"]*)"[^>]*>\\s*${text}`).exec(html)?.[1] ?? ""
  ).split(/\s+/);

const MOVER = {
  primary: "ein sehr langes keyword das nicht in eine zeile passt",
  secondary: "SERP-Tracking · Position 29 → 30+",
  value: "herausgefallen",
  tone: "worse",
};

describe("RhRow", () => {
  it("wraps the second line on request instead of cutting a place change (RANKH-153)", async () => {
    const html = await render({ ...MOVER, wrapSecondary: true });
    const secondary = classesOf(html, MOVER.secondary);

    expect(secondary).toContain("break-words");
    expect(secondary).not.toContain("truncate");
    expect(secondary).not.toContain("sm:truncate");
    /* A long keyword may still be cut. */
    expect(classesOf(html, MOVER.primary)).toContain("truncate");
  });

  it("still cuts the second line without the option", async () => {
    const html = await render(MOVER);
    expect(classesOf(html, MOVER.secondary)).toContain("truncate");
    expect(
      classesOf(await render({ ...MOVER, wrap: true }), MOVER.secondary),
    ).toContain("sm:truncate");
  });

  it("is used by the dashboard's winners and losers", () => {
    const page = readFileSync("app/pages/project/[project]/index.vue", "utf8");
    const movers = page.slice(
      page.indexOf('v-for="list in moverLists"'),
      page.indexOf("</RhRowList>"),
    );
    expect(movers).toMatch(/<RhRow[^>]*\swrap-secondary\s/);
  });
});
