/* Test-only: renders the Striking Distance tabs to HTML with stubbed Nuxt parts. */
import * as googleIndexUtils from "../utils/google-index";
import * as gscPeriod from "../utils/gsc-period";
import * as prototypeFormat from "../utils/prototype-format";
import * as searchChances from "../utils/search-chances";
import * as sectionStateUtils from "../utils/section-state";
import * as brandUtils from "../../shared/utils/project-keyword-query-paths";
import * as pagePaths from "../utils/project-page-paths";
import * as serpNormalize from "../../shared/utils/serp-keyword-normalize";
import * as serpScore from "../../shared/utils/serp-keyword-score";
import * as strikingDistance from "../../shared/utils/striking-distance";
import { loadSfc, renderToString, vue } from "./load-sfc";
import { englishT, germanT } from "./locale-t";
import { mount } from "./mount";

const modules = {
  "~/utils/google-index": googleIndexUtils,
  "~/utils/gsc-period": gscPeriod,
  "~/utils/prototype-format": prototypeFormat,
  "~/utils/search-chances": searchChances,
  "~/utils/section-state": sectionStateUtils,
  "~~/shared/utils/project-keyword-query-paths": brandUtils,
  "~/utils/project-page-paths": pagePaths,
  "~~/shared/utils/serp-keyword-normalize": serpNormalize,
  "~~/shared/utils/serp-keyword-score": serpScore,
  "~~/shared/utils/striking-distance": strikingDistance,
};

/** A resource as `useSectionResource` hands it out, already answered. */
export const answered = (data: unknown, status = "success") => ({
  data: vue.ref(data),
  status: vue.ref(status),
  refresh: () => {},
});

const stub =
  (tag: string, ...shown: string[]) =>
  (
    props: Record<string, unknown>,
    { slots }: { slots: { default?: () => unknown } },
  ) =>
    vue.h(tag, [
      ...shown.map((name) =>
        String(
          props[name] ??
            props[name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)] ??
            "",
        ),
      ),
      slots.default?.() as never,
    ]);

async function chanceComponents(
  name: string,
  resources: Record<string, ReturnType<typeof answered>>,
  locale: "de" | "en" = "de",
) {
  const t = locale === "en" ? englishT : germanT;
  const globals = {
    ref: vue.ref,
    computed: vue.computed,
    watch: vue.watch,
    nextTick: vue.nextTick,
    useI18n: () => ({ t, locale: vue.ref(locale) }),
    useLocalePath: () => (path: string) => path,
    useReturnFocus: () => {},
    /* The price shows only where there is something to track. */
    useTrackEstimate: (_project: string, keywords: unknown) => ({
      first: vue.computed(() =>
        (vue.toValue(keywords as never) as string[]).length ? "0,20 $" : null,
      ),
      monthly: vue.computed(() =>
        (vue.toValue(keywords as never) as string[]).length ? "1,20 $" : null,
      ),
    }),
    useSectionResource: (_project: string, resource: string) =>
      resources[resource] ?? answered(null, "pending"),
  };
  const load = (file: string) =>
    loadSfc(`app/components/app/${file}.vue`, {
      modules,
      globals,
      render: true,
    });

  const root = await load(name);
  const children: [string, unknown][] = [];
  for (const child of [
    "ScoreStack",
    "ChanceParts",
    "ChanceState",
    "ChanceSkeleton",
    "ChanceQueryPanel",
    "ChancePagePanel",
    "ChanceSerpBlock",
    "ChanceSerpPanel",
    "ChanceSerpEmpty",
    "ChancePageFacts",
  ]) {
    children.push([`App${child}`, await load(child)]);
  }
  children.push(
    ["NuxtLink", stub("a", "to")],
    ["RhButton", stub("button", "to")],
    ["RhSearchField", stub("input", "label")],
    ["AppFilterSelect", stub("select-stub", "label")],
    ["RhSparkline", stub("spark")],
    ["RhLineChart", stub("chart", "summary")],
    [
      "AppTrackKeywordDialog",
      stub("track-dialog", "triggerLabel", "initialKeywords"),
    ],
    ["AppNoteCreateDialog", () => null],
    ["AppWebsiteCheckLight", stub("light", "state")],
    ["Icon", () => null],
  );
  const register = (app: {
    config: { globalProperties: Record<string, unknown> };
    component: (name: string, component: never) => unknown;
  }) => {
    app.config.globalProperties.$t = t;
    for (const [child, component] of children) {
      app.component(child, component as never);
    }
  };
  return { root, register };
}

export async function renderChance(
  name: string,
  props: Record<string, unknown>,
  resources: Record<string, ReturnType<typeof answered>> = {},
  locale: "de" | "en" = "de",
) {
  const { root, register } = await chanceComponents(name, resources, locale);
  const app = vue.createSSRApp(root, props);
  register(app as never);
  return renderToString(app);
}

/** The same component on plain nodes (`mount.ts`), so a test can click it. */
export async function mountChance(
  name: string,
  props: Record<string, unknown>,
  resources: Record<string, ReturnType<typeof answered>> = {},
) {
  const { root, register } = await chanceComponents(name, resources);
  const host = {
    render: () =>
      vue.h(vue.Suspense, null, { default: () => vue.h(root, props) }),
  };
  const mounted = mount(
    host,
    () => ({}),
    (app) => register(app as never),
  );
  /* A tab with a top-level `await` appears a turn later. */
  await new Promise((resolve) => setTimeout(resolve, 0));
  return mounted;
}
