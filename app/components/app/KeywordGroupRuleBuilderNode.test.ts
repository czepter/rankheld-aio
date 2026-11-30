import { useVModel } from "@vueuse/core";
import { describe, expect, it } from "vitest";
import { loadSfc, renderToString, vue } from "../../test/load-sfc";

async function renderBuilder(terms: string[]) {
  const Input = await loadSfc("app/components/ui/input/Input.vue", {
    modules: { "@vueuse/core": { useVModel } },
    globals: { ref: vue.ref, cn: (...classes: unknown[]) => String(classes) },
    render: true,
  });
  const Builder = await loadSfc(
    "app/components/app/KeywordGroupRuleBuilderNode.vue",
    { modules: { "~/components/ui/input": { Input } }, render: true },
  );
  const app = vue.createSSRApp(Builder, {
    node: {
      kind: "group",
      id: "group-1",
      operator: "or",
      not: false,
      rules: terms.map((term, index) => ({
        kind: "rule",
        id: `rule-${index}`,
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
  });
  /* Auto-imports a template uses are looked up on the instance. */
  Object.assign(app.config.globalProperties, {
    cn: (...classes: unknown[]) => String(classes),
  });
  for (const name of [
    "Select",
    "SelectTrigger",
    "SelectValue",
    "SelectContent",
    "SelectItem",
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
});
