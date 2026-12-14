/* Test-only: renders one of the page detail or audit components to a string,
   with the real utils and the real small `Rh` parts and the German texts. */
import * as auditModel from "../utils/audit-model";
import * as auditLighthouse from "../utils/audit-lighthouse";
import * as auditResults from "../utils/audit-results";
import * as detailFormat from "../utils/detail-format";
import * as googleIndex from "../utils/google-index";
import * as lighthouse from "../utils/lighthouse";
import * as prototypeFormat from "../utils/prototype-format";
import * as sectionStateUtil from "../utils/section-state";
import * as sharedLighthouse from "../../shared/types/lighthouse";
import { loadSfc, renderToString, vue } from "./load-sfc";
import { germanT } from "./locale-t";

const modules = {
  "~/utils/audit-lighthouse": auditLighthouse,
  "~/utils/audit-model": auditModel,
  "~/utils/section-state": sectionStateUtil,
  "~/utils/audit-results": auditResults,
  "~/utils/detail-format": detailFormat,
  "~/utils/google-index": googleIndex,
  "~/utils/lighthouse": lighthouse,
  "~/utils/prototype-format": prototypeFormat,
  "~~/shared/types/lighthouse": sharedLighthouse,
};

const NuxtLink = vue.defineComponent({
  /* `href` is declared so that an unset one does not overwrite the link. */
  props: ["to", "href"],
  setup:
    (props, { slots }) =>
    () =>
      vue.h(
        "a",
        { href: typeof props.to === "string" ? props.to : "#" },
        slots.default?.(),
      ),
});

/* What `useAuth` answers; a test flips it. */
export const viewer = { isAdmin: false };

const globals = {
  computed: vue.computed,
  ref: vue.ref,
  watch: vue.watch,
  useI18n: () => ({ t: germanT }),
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
  AppDetailState: "app/components/app/DetailState.vue",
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
