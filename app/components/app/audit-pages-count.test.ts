/* The line under the pages of a run agrees with the number of pages, in German
   and English. */
import { describe, expect, it } from "vitest";

import * as detailFormat from "../../../shared/utils/detail-format";
import { loadSfc, vue } from "../../test/load-sfc";
import { englishT, germanT } from "../../test/locale-t";
import { findAll, mount, settle, textOf } from "../../test/mount";
import * as auditModel from "../../utils/audit-model";
import * as auditResults from "../../utils/audit-results";
import * as projectPagePaths from "../../utils/project-page-paths";
import * as prototypeFormat from "../../utils/prototype-format";

const page = (id: number) => ({
  id,
  pageCuid: null,
  url: `https://example.com/${id}`,
  statusCode: 200,
  crawlResult: "fetched",
  title: null,
  h1Count: null,
  wordCount: null,
  imageCount: null,
  imagesMissingAlt: null,
  responseTimeMs: null,
  clicks28d: null,
});

async function countLine(t: typeof germanT, shown: number, total: number) {
  const component = await loadSfc("app/components/app/AuditPages.vue", {
    render: true,
    modules: {
      "~/utils/audit-model": auditModel,
      "~/utils/audit-results": auditResults,
      "~~/shared/utils/detail-format": detailFormat,
      "~/utils/project-page-paths": projectPagePaths,
      "~/utils/prototype-format": prototypeFormat,
    },
    globals: {
      computed: vue.computed,
      onBeforeUnmount: vue.onBeforeUnmount,
      onMounted: vue.onMounted,
      ref: vue.ref,
      watch: vue.watch,
      useI18n: () => ({ t }),
      useLocalePath: () => (to: string) => to,
      $fetch: async () => ({
        pages: Array.from({ length: shown }, (_, index) => page(index + 1)),
        nextCursor: null,
        total,
      }),
    },
  });
  const root = mount(
    component,
    () => ({
      projectId: "p1",
      run: { cuid: "r1", startUrl: "https://example.com/" },
      view: { filters: {}, sort: "url", direction: "asc" },
      selected: [],
    }),
    (app) => {
      Object.assign(app.config.globalProperties, { $t: t });
      /* The child parts add nothing to the line. */
      for (const name of [
        "AppAuditPagePanel",
        "AppFilterSelect",
        "NuxtLink",
        "RhButton",
        "RhChip",
        "RhFilterBar",
        "RhSearchField",
      ]) {
        app.component(name, { render: () => null });
      }
    },
  );
  await settle();
  const [line] = findAll(
    root,
    (node) => node.tag === "span" && / (von|of) /.test(textOf(node)),
  );
  return textOf(line!);
}

describe("the count under the pages of a run", () => {
  it.each([
    ["de", germanT, 1, 1, "1 von 1 Seite"],
    ["de", germanT, 1, 2, "1 von 2 Seiten"],
    ["de", germanT, 50, 120, "50 von 120 Seiten"],
    ["en", englishT, 1, 1, "1 of 1 page"],
    ["en", englishT, 1, 2, "1 of 2 pages"],
    ["en", englishT, 50, 120, "50 of 120 pages"],
  ])("agrees with the total (%s, %#)", async (_, t, shown, total, expected) => {
    expect(await countLine(t, shown, total)).toBe(expected);
  });
});
