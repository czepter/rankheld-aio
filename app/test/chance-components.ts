/* Test-only: renders the Striking Distance tabs to HTML with stubbed Nuxt parts. */
import * as gscPeriod from "../utils/gsc-period";
import * as prototypeFormat from "../utils/prototype-format";
import * as searchChances from "../utils/search-chances";
import * as sectionStateUtils from "../utils/section-state";
import * as brandUtils from "../../shared/utils/project-keyword-query-paths";
import * as strikingDistance from "../../shared/utils/striking-distance";
import { loadSfc, renderToString, vue } from "./load-sfc";
import { germanT } from "./locale-t";

const modules = {
  "~/utils/gsc-period": gscPeriod,
  "~/utils/prototype-format": prototypeFormat,
  "~/utils/search-chances": searchChances,
  "~/utils/section-state": sectionStateUtils,
  "~~/shared/utils/project-keyword-query-paths": brandUtils,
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
      ...shown.map((name) => String(props[name] ?? "")),
      slots.default?.() as never,
    ]);

export async function renderChance(
  name: string,
  props: Record<string, unknown>,
  resources: Record<string, ReturnType<typeof answered>> = {},
) {
  const globals = {
    ref: vue.ref,
    computed: vue.computed,
    watch: vue.watch,
    nextTick: vue.nextTick,
    useI18n: () => ({ t: germanT, locale: vue.ref("de") }),
    useLocalePath: () => (path: string) => path,
    useReturnFocus: () => {},
    useSectionResource: (_project: string, resource: string) =>
      resources[resource] ?? answered(null, "pending"),
  };
  const load = (file: string) =>
    loadSfc(`app/components/app/${file}.vue`, {
      modules,
      globals,
      render: true,
    });

  const app = vue.createSSRApp(await load(name), props);
  app.config.globalProperties.$t = germanT as never;
  for (const child of [
    "ScoreStack",
    "ChanceParts",
    "ChanceState",
    "ChanceSkeleton",
    "ChanceQueryPanel",
    "ChancePagePanel",
  ]) {
    app.component(`App${child}`, await load(child));
  }
  app.component("NuxtLink", stub("a", "to"));
  app.component("RhButton", stub("button", "to"));
  app.component("RhSearchField", stub("input", "label"));
  app.component("AppFilterSelect", stub("select-stub", "label"));
  app.component("RhLineChart", stub("chart", "summary"));
  app.component("AppTrackKeywordDialog", stub("track", "triggerLabel"));
  app.component("AppNoteCreateDialog", () => null);
  app.component("Icon", () => null);
  return renderToString(app);
}
