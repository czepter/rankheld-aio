/* Test-only: loads a comparison section with the real card, row, cell and
   swatch parts around it, and plain stand-ins for the rest. */

import { loadSfc, renderToString, vue } from "./load-sfc";
import { germanT } from "./locale-t";
import * as columns from "~~/shared/utils/page-comparison-columns";
import * as gaps from "~~/shared/utils/page-comparison-gaps";
import * as lighthouse from "~~/shared/utils/page-comparison-lighthouse";
import * as positions from "../utils/page-comparison-positions";
import * as rows from "~~/shared/utils/page-comparison-rows";
import * as rowsOverview from "~~/shared/utils/page-comparison-rows-overview";
import * as standing from "~~/shared/utils/page-comparison-standing-view";
import * as format from "~~/shared/utils/page-comparison-format";
import * as match from "~~/shared/utils/page-comparison-match";
import * as targetMatch from "../../shared/utils/target-match";
import * as types from "../../shared/types/page-comparison";
import * as standingShared from "~~/shared/utils/page-comparison-standing";

const modules = {
  "~~/shared/types/page-comparison": types,
  "~~/shared/utils/page-comparison-match": match,
  "~~/shared/utils/target-match": targetMatch,
  "~~/shared/utils/page-comparison-standing": standingShared,
  "~~/shared/utils/page-comparison-columns": columns,
  "~~/shared/utils/page-comparison-format": format,
  "~~/shared/utils/page-comparison-gaps": gaps,
  "~~/shared/utils/page-comparison-lighthouse": lighthouse,
  "~/utils/page-comparison-positions": positions,
  "~~/shared/utils/page-comparison-rows": rows,
  "~~/shared/utils/page-comparison-rows-overview": rowsOverview,
  "~~/shared/utils/page-comparison-standing-view": standing,
};

export const loadPart = (name: string, globals: Record<string, unknown> = {}) =>
  loadSfc(`app/components/app/${name}.vue`, {
    modules,
    globals: {
      computed: vue.computed,
      ref: vue.ref,
      nextTick: vue.nextTick,
      useI18n: () => ({ t: germanT, locale: vue.ref("de") }),
      useReturnFocus: () => {},
      ...globals,
    },
    render: true,
  });

/** The shared parts every section is drawn from, keyed by component name. */
export async function loadParts() {
  return {
    AppPageComparisonCard: await loadPart("PageComparisonCard"),
    AppPageComparisonRow: await loadPart("PageComparisonRow"),
    AppPageComparisonCell: await loadPart("PageComparisonCell"),
    AppPageComparisonSwatch: await loadPart("PageComparisonSwatch"),
  };
}

type Slots = { default?: () => unknown };
const passThrough = (tag: string) =>
  vue.defineComponent({
    setup:
      (_p, { slots }: { slots: Slots }) =>
      () =>
        vue.h(tag, slots.default?.() as never),
  });

/** Stand-ins for the UI kit: RhMeter, RhChip, Icon, the line chart. */
export function registerKit(app: {
  component: (name: string, component: unknown) => unknown;
  config: { globalProperties: Record<string, unknown> };
}) {
  app.config.globalProperties.$t = germanT as never;
  app.component("Icon", { render: () => null });
  app.component("RhChip", passThrough("em"));
  app.component("RhButton", passThrough("button"));
  app.component("RhMeter", {
    props: ["pct", "color"],
    setup: (p: { pct: number; color: string }) => () =>
      vue.h("i", { class: `meter ${p.color}`, "data-pct": p.pct }),
  });
  app.component("AppDetailState", {
    props: ["kind"],
    emits: ["retry"],
    setup:
      (p: { kind: string }, { emit }: { emit: (e: "retry") => void }) =>
      () =>
        vue.h("div", { "data-state": p.kind, onClick: () => emit("retry") }),
  });
  app.component("RhLineChart", {
    props: ["startDate", "endDate", "series", "summary", "axis", "inverted"],
    setup: (p: Record<string, unknown>) => () =>
      vue.h("figure", {
        "data-summary": p.summary,
        "data-series": (p.series as unknown[]).length,
      }),
  });
}

export async function renderPart(
  name: string,
  props: Record<string, unknown>,
  extraComponents: Record<string, unknown> = {},
  globals: Record<string, unknown> = {},
) {
  const root = await loadPart(name, globals);
  const parts = await loadParts();
  const app = vue.createSSRApp({ render: () => vue.h(root as never, props) });
  registerKit(app);
  for (const [key, value] of Object.entries({ ...parts, ...extraComponents })) {
    app.component(key, value as never);
  }
  return renderToString(app);
}
