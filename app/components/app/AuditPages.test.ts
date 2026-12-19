import { describe, expect, it } from "vitest";

import * as auditModel from "../../utils/audit-model";
import * as auditResults from "../../utils/audit-results";
import * as detailFormat from "~~/shared/utils/detail-format";
import * as projectPagePaths from "../../utils/project-page-paths";
import * as prototypeFormat from "../../utils/prototype-format";
import { loadSfc, renderToString, vue } from "../../test/load-sfc";
import { germanT } from "../../test/locale-t";

async function render(query: Record<string, string>) {
  const emitted: Array<Record<string, string | undefined>> = [];
  const component = await loadSfc("app/components/app/AuditPages.vue", {
    modules: {
      "~/utils/audit-model": auditModel,
      "~/utils/audit-results": auditResults,
      "~~/shared/utils/detail-format": detailFormat,
      "~/utils/project-page-paths": projectPagePaths,
      "~/utils/prototype-format": prototypeFormat,
    },
    globals: {
      ref: vue.ref,
      computed: vue.computed,
      watch: vue.watch,
      onMounted: () => undefined,
      onBeforeUnmount: () => undefined,
      useI18n: () => ({ t: germanT }),
      useLocalePath: () => (to: string) => to,
      navigateTo: () => undefined,
      $fetch: async () => ({ pages: [], nextCursor: null, total: 0 }),
    },
    render: true,
  });
  const app = vue.createSSRApp(component, {
    projectId: "p",
    run: { cuid: "r", startUrl: "https://example.com/" },
    view: auditResults.pagesView(query),
    selected: [],
    onView: (value: Record<string, string | undefined>) => emitted.push(value),
  });
  Object.assign(app.config.globalProperties, { $t: germanT });
  for (const name of ["RhFilterBar", "RhSearchField", "AppFilterSelect"]) {
    app.component(name, {
      setup:
        (_props: object, { slots }: { slots: { default?: () => unknown } }) =>
        () =>
          vue.h("div", slots.default?.() as never),
    });
  }
  return { html: await renderToString(app), emitted };
}

const chips = (html: string) =>
  [
    ...html.matchAll(
      /<button[^>]*aria-pressed="(true|false)"[^>]*>\s*([^<]+?)\s*</g,
    ),
  ].map((m) => `${m[2]}:${m[1]}`);

describe("AuditPages filter chips", () => {
  it("offers a chip for every filter the content list links to", async () => {
    const { html } = await render({});
    expect(chips(html)).toEqual([
      "Bilder ohne Alt-Text:false",
      "Langsamer als 1,5 s:false",
      "noindex:false",
      "Title fehlt:false",
      "Beschreibung fehlt:false",
    ]);
  });

  it.each([
    ["noindex", "noindex"],
    ["missingTitle", "Title fehlt"],
    ["missingDescription", "Beschreibung fehlt"],
  ])("shows %s as active, so it can be removed", async (key, label) => {
    const { html } = await render({ [key]: "true" });
    expect(chips(html)).toContain(`${label}:true`);
    expect(chips(html).filter((chip) => chip.endsWith(":true"))).toHaveLength(
      1,
    );
  });
});
