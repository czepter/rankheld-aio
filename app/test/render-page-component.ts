/* Test-only: renders one of the page detail or audit components to a string,
   with the real utils and the real small `Rh` parts and the German texts. */
import * as auditModel from "../utils/audit-model";
import * as auditLighthouse from "../utils/audit-lighthouse";
import * as auditOverview from "../utils/audit-overview";
import * as auditResults from "../utils/audit-results";
import * as detailFormat from "~~/shared/utils/detail-format";
import * as googleIndex from "../utils/google-index";
import * as lighthouse from "~~/shared/utils/lighthouse";
import * as onpageLighthouse from "../utils/onpage-lighthouse";
import * as prototypeFormat from "../utils/prototype-format";
import * as sectionStateUtil from "../utils/section-state";
import * as rhChart from "../utils/rh-chart";
import * as rhDelta from "~~/shared/utils/rh-delta";
import * as kpiSelect from "../utils/kpi-select";
import * as sharedLighthouse from "../../shared/types/lighthouse";
import { loadSfc, renderToString, vue } from "./load-sfc";
import { germanT } from "./locale-t";

const modules = {
  "~/utils/audit-lighthouse": auditLighthouse,
  "~/utils/audit-model": auditModel,
  "~/utils/section-state": sectionStateUtil,
  "~/utils/audit-overview": auditOverview,
  "~/utils/audit-results": auditResults,
  "~/utils/onpage-lighthouse": onpageLighthouse,
  "~/utils/kpi-select": kpiSelect,
  "~/utils/rh-chart": rhChart,
  "~~/shared/utils/rh-delta": rhDelta,
  "~~/shared/utils/detail-format": detailFormat,
  "~/utils/google-index": googleIndex,
  "~~/shared/utils/lighthouse": lighthouse,
  "~/utils/prototype-format": prototypeFormat,
  "~~/shared/types/lighthouse": sharedLighthouse,
};

/* A route object is written as its path and query, the way a link shows it. */
const hrefOf = (to: unknown): string => {
  if (typeof to === "string") return to;
  const route = to as { path?: string; query?: Record<string, string> } | null;
  if (!route?.path) return "#";
  const query = new URLSearchParams(route.query ?? {}).toString();
  return query ? `${route.path}?${query}` : route.path;
};

const NuxtLink = vue.defineComponent({
  /* `href` is declared so that an unset one does not overwrite the link. */
  props: ["to", "href"],
  setup:
    (props, { slots }) =>
    () =>
      vue.h("a", { href: hrefOf(props.to) }, slots.default?.()),
});

/* What `useAuth` answers; a test flips it. */
export const viewer = { isAdmin: false };

const globals = {
  computed: vue.computed,
  onMounted: vue.onMounted,
  ref: vue.ref,
  watch: vue.watch,
  useI18n: () => ({ t: germanT, locale: { value: "de" } }),
  resolveComponent: () => NuxtLink,
  useAuth: () => ({ isAdmin: vue.ref(viewer.isAdmin) }),
  useLocalePath: () => (to: string) => to,
};

const load = (path: string) =>
  loadSfc(path, { modules, globals, render: true });

const REAL = {
  RhChip: "app/components/rh/RhChip.vue",
  RhButton: "app/components/rh/RhButton.vue",
  RhCard: "app/components/rh/RhCard.vue",
  RhFacts: "app/components/rh/RhFacts.vue",
  RhMeter: "app/components/rh/RhMeter.vue",
  RhRowList: "app/components/rh/RhRowList.vue",
  RhSegmented: "app/components/rh/RhSegmented.vue",
  RhSegToggle: "app/components/rh/RhSegToggle.vue",
  AppDetailState: "app/components/app/DetailState.vue",
  AppAuditBarList: "app/components/app/AuditBarList.vue",
  AppAuditPanelCaption: "app/components/app/AuditPanelCaption.vue",
  AppAuditRatingBars: "app/components/app/AuditRatingBars.vue",
  RhDetailKpiStrip: "app/components/rh/RhDetailKpiStrip.vue",
  RhKpi: "app/components/rh/RhKpi.vue",
  RhKpiPick: "app/components/rh/RhKpiPick.vue",
  AppGoogleStatusChip: "app/components/app/GoogleStatusChip.vue",
  AppLighthouseDeviceFindings:
    "app/components/app/LighthouseDeviceFindings.vue",
  AppLighthouseExportMenu: "app/components/app/LighthouseExportMenu.vue",
  AppInspectionResultLine: "app/components/app/InspectionResultLine.vue",
  AppPagesInspectBar: "app/components/app/PagesInspectBar.vue",
  AppPageDetailPerformanceSummary:
    "app/components/app/PageDetailPerformanceSummary.vue",
};

/* Their slots are all these add to the text. */
const SLOT_ONLY = [
  "DropdownMenu",
  "DropdownMenuTrigger",
  "DropdownMenuContent",
  "DropdownMenuLabel",
  "DropdownMenuItem",
  "Popover",
  "PopoverTrigger",
  "PopoverContent",
];

export async function renderPageComponent(
  path: string,
  props: Record<string, unknown>,
  extra: {
    /** More auto-imports the component calls. */
    globals?: Record<string, unknown>;
    /** Stand-ins for components that fetch or teleport. */
    components?: Record<string, object>;
  } = {},
): Promise<string> {
  const component = await loadSfc(path, {
    modules,
    globals: { ...globals, ...extra.globals },
    render: true,
  });
  const app = vue.createSSRApp(component, props);
  Object.assign(app.config.globalProperties, { $t: germanT });
  app.component("NuxtLink", NuxtLink);
  app.component("Icon", { render: () => null });
  for (const name of SLOT_ONLY) {
    app.component(name, {
      setup:
        (_props: object, { slots }: { slots: { default?: () => unknown } }) =>
        () =>
          vue.h("div", slots.default?.() as never),
    });
  }
  /* Drawings are not part of the text; a chart says only what it shows. */
  for (const name of ["RhKpiChart", "RhStackedBarChart"]) {
    app.component(name, { render: () => null });
  }
  app.component("AppAuditRunChart", {
    props: ["chart", "showTitle"],
    setup: (given: Record<string, unknown>) => () =>
      vue.h(
        "div",
        { "data-chart": "" },
        given.showTitle === false
          ? ""
          : (given.chart as { title: string }).title,
      ),
  });
  app.component("RhKpiStrip", {
    props: ["kpis"],
    setup: (given: Record<string, unknown>) => () =>
      vue.h(
        "dl",
        (given.kpis as Array<Record<string, unknown>>).map((kpi) =>
          vue.h(
            "div",
            [kpi.label, kpi.value, kpi.change, kpi.note]
              .filter(Boolean)
              .join(" | "),
          ),
        ),
      ),
  });
  for (const [name, file] of Object.entries(REAL)) {
    app.component(name, await load(file));
  }
  for (const [name, stub] of Object.entries(extra.components ?? {})) {
    app.component(name, stub);
  }
  return renderToString(app);
}

/** The visible text, one space between the parts. */
export const textOf = (html: string) =>
  html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
