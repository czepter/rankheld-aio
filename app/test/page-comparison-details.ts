/* Test-only: mounts one detail section of the page comparison with the real
   card, row and cell parts around it. */
import { vi } from "vitest";
import * as vue from "vue";

import type {
  PageComparisonDto,
  PageComparisonPageDto,
} from "../../shared/types/page-comparison";
import * as backlinksView from "../utils/backlinks-view";
import * as columns from "~~/shared/utils/page-comparison-columns";
import * as detailFormat from "~~/shared/utils/detail-format";
import * as format from "~~/shared/utils/page-comparison-format";
import * as money from "~~/shared/utils/money";
import * as lighthouse from "~~/shared/utils/page-comparison-lighthouse";
import * as rows from "~~/shared/utils/page-comparison-rows";
import * as rowsDetails from "~~/shared/utils/page-comparison-rows-details";
import * as standing from "~~/shared/utils/page-comparison-standing-view";
import { useMoney } from "../composables/useMoney";
import { usePageComparisonBacklinks } from "../composables/usePageComparisonBacklinks";
import { usePaidAction } from "../composables/usePaidAction";
import { useProjectSpend } from "../composables/useProjectSpend";
import { germanT } from "./locale-t";
import { loadSfc, vue as sfcVue } from "./load-sfc";
import { mount, settle, textOf } from "./mount";
import { uiKit } from "./ui-kit";

export const page = (
  slot: number,
  over: Partial<PageComparisonPageDto> = {},
): PageComparisonPageDto =>
  ({
    id: `p${slot}`,
    slot,
    role: slot === 0 ? "own" : "rival",
    status: "done",
    signals: null,
    lighthouse: null,
    backlinks: null,
    ...over,
  }) as PageComparisonPageDto;

export const comparison = (
  pages: PageComparisonPageDto[],
  derived: Partial<PageComparisonDto["derived"]> = {},
  over: Partial<PageComparisonDto> = {},
): PageComparisonDto =>
  ({
    id: "c1",
    device: "mobile",
    pages,
    derived: {
      best: {},
      standings: {},
      terms: { words: [], pairs: [], totalTerms: { words: 0, pairs: 0 } },
      ...derived,
    },
    ...over,
  }) as unknown as PageComparisonDto;

/** What the caller of a mounted section may do; a viewer may not spend. */
export const access = { spend: true };

const modules = {
  "~/composables/useProjectCapabilities": {
    useProjectCapabilities: () => ({ can: () => access.spend }),
  },
  "~~/shared/utils/page-comparison-columns": columns,
  "~~/shared/utils/detail-format": detailFormat,
  "~~/shared/utils/page-comparison-format": format,
  "~~/shared/utils/page-comparison-lighthouse": lighthouse,
  "~~/shared/utils/page-comparison-rows": rows,
  "~~/shared/utils/page-comparison-rows-details": rowsDetails,
  "~~/shared/utils/page-comparison-standing-view": standing,
  "~/utils/backlinks-view": backlinksView,
  "~~/shared/utils/money": money,
  "~/composables/usePageComparisonBacklinks": { usePageComparisonBacklinks },
  "~/composables/usePaidAction": { usePaidAction },
  "~/composables/useMoney": { useMoney },
};

export async function mountSection(
  name: string,
  props: Record<string, unknown>,
  fetch: (url: string, options?: unknown) => unknown = () => null,
) {
  const i18n = () => ({ t: germanT, locale: vue.ref("de") });
  const $fetch = vi.fn(async (url: string, options?: unknown) =>
    fetch(url, options),
  );
  const globals = {
    ref: sfcVue.ref,
    computed: sfcVue.computed,
    watch: sfcVue.watch,
    onMounted: sfcVue.onMounted,
    useI18n: i18n,
    useMoney,
    $fetch,
    useProjectSpend,
  };
  vi.stubGlobal("$fetch", $fetch);
  vi.stubGlobal("useI18n", i18n);
  vi.stubGlobal("useAsyncData", () => ({
    data: vue.ref(null),
    refresh: async () => {},
  }));
  const load = (file: string) =>
    loadSfc(`app/components/${file}.vue`, { modules, globals, render: true });
  const component = await load(`app/${name}`);
  const parts = {
    AppPageComparisonCard: await load("app/PageComparisonCard"),
    AppPageComparisonRow: await load("app/PageComparisonRow"),
    AppPageComparisonCell: await load("app/PageComparisonCell"),
    AppPageComparisonSwatch: await load("app/PageComparisonSwatch"),
    AppPaidActionConfirm: await load("app/PaidActionConfirm"),
    RhSegmented: await load("rh/RhSegmented"),
  };
  const root = mount(
    component,
    () => props,
    (app) => {
      uiKit(app);
      app.config.warnHandler = () => {};
      app.component("RhMeter", {
        props: ["pct", "color"],
        setup: (p: Record<string, unknown>) => () =>
          sfcVue.h("i", { "data-pct": p.pct }),
      });
      app.component("RhChip", {
        setup:
          (_: unknown, { slots }: { slots: { default?: () => unknown } }) =>
          () =>
            sfcVue.h("em", slots.default?.() as never),
      });
      for (const [key, value] of Object.entries(parts)) {
        app.component(key, value as never);
      }
    },
  );
  await settle();
  await settle();
  return { root, text: () => textOf(root).replace(/\s/g, " "), $fetch };
}
