import { useVModel } from "@vueuse/core";
import { describe, expect, it } from "vitest";
import * as pageMatch from "../../../shared/utils/page-group-match";
import { loadSfc, renderToString, vue } from "../../test/load-sfc";
import { germanT } from "../../test/locale-t";

type RenderOptions = {
  not?: boolean;
  fieldSelect?: boolean;
};

async function renderBuilder(
  terms: string[],
  { not = false, fieldSelect = false }: RenderOptions = {},
) {
  const Input = await loadSfc("app/components/ui/input/Input.vue", {
    modules: { "@vueuse/core": { useVModel } },
    globals: { ref: vue.ref, cn: (...classes: unknown[]) => String(classes) },
    render: true,
  });
  const Builder = await loadSfc(
    "app/components/app/KeywordGroupRuleBuilderNode.vue",
    {
      modules: {
        "~/components/ui/input": { Input },
        "~~/shared/utils/page-group-match": pageMatch,
      },
      render: true,
    },
  );
  const app = vue.createSSRApp(Builder, {
    node: {
      kind: "group",
      id: "group-1",
      operator: "or",
      not,
      rules: terms.map((term, index) => ({
        kind: "rule",
        id: `rule-${index}`,
        field: "url",
        mode: "contains",
        term,
        not: false,
      })),
    },
    path: [],
    depth: 0,
    simpleMode: true,
    canDelete: false,
    actions: {},
    fieldSelect,
  });
  /* Auto-imports a template uses are looked up on the instance. */
  Object.assign(app.config.globalProperties, {
    cn: (...classes: unknown[]) => String(classes),
    $t: germanT,
  });
  /* The select parts keep their content and attributes, so both show. */
  for (const name of [
    "Select",
    "SelectTrigger",
    "SelectContent",
    "SelectItem",
  ]) {
    app.component(name, {
      setup:
        (_props: object, { slots }: { slots: { default?: () => unknown } }) =>
        () =>
          vue.h("div", slots.default?.() as never),
    });
  }
  for (const name of [
    "SelectValue",
    "Icon",
    "Button",
    "AppRuleJoinSeparator",
  ]) {
    app.component(name, { render: () => null });
  }
  return renderToString(app);
}

describe("KeywordGroupRuleBuilderNode", () => {
  /* The shared input is bound with v-model, which wins over a plain `value`:
     existing rules opened as empty fields. */
  it("shows the stored term in each term field", async () => {
    const html = await renderBuilder(["hochzeit", "wedding"]);
    const values = [
      ...html.matchAll(/<input[^>]*aria-label="Suchbegriff"[^>]*>/g),
    ].map((input) => /\svalue="([^"]*)"/.exec(input[0])?.[1] ?? "");

    expect(values).toEqual(["hochzeit", "wedding"]);
  });

  /* A group with one rule hides its operator, never its negation. */
  it("shows the negation of a group with one rule", async () => {
    const negated = await renderBuilder(["a"], { not: true });
    const plain = await renderBuilder(["a"]);

    expect(negated).toMatch(/<input[^>]*type="checkbox"[^>]*checked/);
    expect(plain).not.toContain('type="checkbox"');
  });

  it("offers the URL and title fields to page rules only", async () => {
    const page = await renderBuilder(["a"], { fieldSelect: true });
    const keyword = await renderBuilder(["a"]);

    expect(page).toContain('aria-label="Feld"');
    expect(page).toContain("Titel");
    expect(keyword).not.toContain('aria-label="Feld"');
  });

  /* The box around a rule must not clip, and no control may drop its ring. */
  it("gives the term and both selects a ring that nothing clips", async () => {
    const html = await renderBuilder(["a"], { fieldSelect: true });
    const controls = [
      ...html.matchAll(
        /<(?:input|div)[^>]*aria-label="(?:Feld|Regelmodus|Suchbegriff)"[^>]*>/g,
      ),
    ].map(([control]) => control);

    expect(controls).toHaveLength(3);
    for (const control of controls) {
      expect(control).toContain("focus-visible:ring-inset");
      expect(control).not.toContain("focus-visible:ring-0");
    }
    expect(html).not.toContain("overflow-hidden");
  });
});
