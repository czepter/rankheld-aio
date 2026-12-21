/* Domain figures cost money: nothing is read and no watch is switched up
   before the price was confirmed, while lowering the watch is saved at once. */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as vue from "vue";

import { usePaidAction } from "../../composables/usePaidAction";
import { useProjectSpend } from "../../composables/useProjectSpend";
import { germanT } from "../../test/locale-t";
import { loadSfc, vue as sfcVue } from "../../test/load-sfc";
import { click, findAll, mount, settle, textOf } from "../../test/mount";
import { uiKit } from "../../test/ui-kit";
import * as auditResults from "../../utils/audit-results";
import * as detailFormat from "~~/shared/utils/detail-format";
import * as money from "~~/shared/utils/money";
import * as sectionStates from "../../utils/section-state";
import * as domainMetrics from "../../../shared/utils/domain-metrics";

const metric = (domain: string, rank: number) => ({
  domain,
  day: "2026-12-11",
  fetchedAt: "2026-12-11T06:00:00.000Z",
  estimatedTraffic: 1140,
  organicKeywords: 312,
  rank,
  referringDomains: 86,
  backlinks: 1240,
  spamScore: 1,
  market: { locationCode: 2276, languageCode: "de" },
});

const comparison = {
  domains: [
    { domain: "beispiel-studio.de", own: true, metric: null },
    {
      domain: "mitbewerber-a.de",
      own: false,
      metric: metric("mitbewerber-a.de", 38),
    },
  ],
  backlinksAvailable: true,
};
const watchStatus = {
  interval: "monthly",
  domain: "beispiel-studio.de",
  history: [
    {
      ...metric("beispiel-studio.de", 31),
      alerts: [{ kind: "traffic_drop", from: 1480, to: 1140 }],
    },
  ],
  backlinksAvailable: true,
};

async function render() {
  const fetch = vi.fn(async (url: string, _options?: unknown) => {
    if (url.endsWith("/estimate")) {
      return { expectedUsd: 0.15, maxUsd: 0.15, units: 4 };
    }
    return url.endsWith("/watch") ? watchStatus : comparison;
  });
  const i18n = () => ({ t: germanT, locale: vue.ref("de") });
  vi.stubGlobal("$fetch", fetch);
  vi.stubGlobal("useI18n", i18n);
  vi.stubGlobal("useAsyncData", () => ({
    data: vue.ref(null),
    refresh: async () => {},
  }));
  const globals = {
    ref: sfcVue.ref,
    computed: sfcVue.computed,
    watch: sfcVue.watch,
    nextTick: sfcVue.nextTick,
    $fetch: fetch,
    useI18n: i18n,
    usePaidAction,
    useProjectSpend,
    useRhListLabels: () => sfcVue.ref({}),
    useAsyncData: () => ({ data: sfcVue.ref(null) }),
    useSectionResource: (_project: string, resource: string) => ({
      data: sfcVue.ref(resource.endsWith("watch") ? watchStatus : comparison),
      status: sfcVue.ref("success"),
      refresh: async () => {},
    }),
  };
  const load = (file: string) =>
    loadSfc(file, {
      modules: {
        vue: sfcVue,
        "~/utils/audit-results": auditResults,
        "~~/shared/utils/detail-format": detailFormat,
        "~~/shared/utils/money": money,
        "~/utils/section-state": sectionStates,
        "~~/shared/utils/domain-metrics": domainMetrics,
        "~/composables/useProjectCapabilities": {
          useProjectCapabilities: () => ({ can: () => true }),
        },
      },
      globals,
      render: true,
    });
  const component = await load("app/components/app/CompetitorDomains.vue");
  const confirm = await load("app/components/app/PaidActionConfirm.vue");
  const root = mount(
    component,
    () => ({ projectId: "p", competitorCount: 1 }),
    (app) => {
      uiKit(app);
      app.config.warnHandler = () => {};
      app.component("AppPaidActionConfirm", confirm as never);
      /* The buttons sit in the card's actions slot. */
      app.component(
        "RhCard",
        sfcVue.defineComponent({
          props: ["title"],
          setup:
            (props, { slots }) =>
            () =>
              sfcVue.h("section", [
                props.title,
                slots.actions?.(),
                slots.default?.(),
              ]),
        }),
      );
      app.component("RhListTable", { render: () => null });
      app.component("RhLineChart", { render: () => null });
      app.component(
        "RhSegmented",
        sfcVue.defineComponent({
          props: ["options"],
          emits: ["update:modelValue"],
          setup:
            (props, { emit }) =>
            () =>
              sfcVue.h(
                "div",
                (props.options as { value: string; label: string }[]).map(
                  (option) =>
                    sfcVue.h(
                      "button",
                      {
                        onClick: () => emit("update:modelValue", option.value),
                      },
                      option.label,
                    ),
                ),
              ),
        }),
      );
    },
  );
  const wait = async () => {
    await settle();
    await settle();
  };
  await wait();
  return {
    text: () => textOf(root).replace(/\s/g, " "),
    /** Every request except the price questions. */
    writes: () =>
      fetch.mock.calls.filter(([url]) => !url.endsWith("/estimate")),
    async press(label: string) {
      click(root, label);
      await wait();
    },
    async confirm() {
      const [button] = findAll(
        root,
        (node) => "data-paid-confirm-button" in node.props,
      );
      (button!.props.onClick as () => void)();
      await wait();
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

const t = (key: string) => germanT(`domainMetrics.${key}`);

describe("domain figures", () => {
  it("shows what was read, a dash where nothing was, and the warnings", async () => {
    const page = await render();

    expect(page.text()).toContain("mitbewerber-a.de");
    expect(page.text()).toContain("–");
    expect(page.text()).toContain("1.480");
    expect(page.writes()).toEqual([]);
  });

  it("reads the figures only after the price was confirmed", async () => {
    const page = await render();

    await page.press(t("compare.fetch"));
    expect(page.writes()).toEqual([]);
    expect(page.text()).toContain("0,15 $");

    await page.confirm();
    expect(page.writes()).toEqual([
      [
        "/api/projects/p/domain-metrics/comparison",
        { method: "POST", body: { maxCostUsd: 0.15 } },
      ],
    ]);
  });

  it("switches the watch up only after the monthly price was confirmed", async () => {
    const page = await render();

    await page.press(t("watch.interval.weekly"));
    expect(page.writes()).toEqual([]);
    expect(page.text()).toContain("im Monat einschalten");

    await page.confirm();
    expect(page.writes()).toEqual([
      [
        "/api/projects/p/domain-metrics/watch",
        { method: "PUT", body: { interval: "weekly", maxCostUsd: 0.15 } },
      ],
    ]);
  });

  it("switches the watch off at once", async () => {
    const page = await render();

    await page.press(t("watch.interval.off"));

    expect(page.writes()).toEqual([
      [
        "/api/projects/p/domain-metrics/watch",
        { method: "PUT", body: { interval: "off" } },
      ],
    ]);
  });
});
