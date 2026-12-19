/* The admin's cost report: loading, failure, empty and filled, and the way into
   a project's limit. */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as vue from "vue";
import type { Component } from "vue";

import { useMoney } from "../../composables/useMoney";
import { germanT } from "../../test/locale-t";
import { loadSfc, vue as sfcVue } from "../../test/load-sfc";
import { click, findAll, mount, settle, textOf } from "../../test/mount";
import { uiKit } from "../../test/ui-kit";
import * as money from "~~/shared/utils/money";
import type { ProviderCostsReport } from "../../../shared/types/provider-costs";

const EMPTY: ProviderCostsReport = {
  period: "month",
  since: "2026-12-01",
  recordedSince: null,
  actualUsd: 0,
  chargedUsd: 0,
  marginUsd: 0,
  unassignedUsd: 0,
  byFeature: [],
  projects: [],
  days: [],
  instance: {
    todayUsd: 0,
    dailyLimitUsd: null,
    monthUsd: 0,
    monthlyLimitUsd: null,
  },
};

const REPORT: ProviderCostsReport = {
  ...EMPTY,
  recordedSince: "2026-12-02",
  actualUsd: 2,
  chargedUsd: 3,
  marginUsd: 1,
  byFeature: [
    {
      feature: "rank_tracking",
      actualUsd: 2,
      chargedUsd: 3,
      marginUsd: 1,
      calls: 40,
      cachedCalls: 4,
    },
  ],
  projects: [
    {
      projectCuid: "abc",
      name: "Shop",
      deleted: false,
      chargedUsd: 3,
      limit: { limitUsd: 15, source: "default" },
      monthChargedUsd: 3,
      byFeature: [
        { feature: "rank_tracking", chargedUsd: 3, calls: 40, cachedCalls: 4 },
      ],
    },
  ],
  days: [{ day: "2026-12-02", actualUsd: 2, chargedUsd: 3 }],
};

async function open(report: ProviderCostsReport | null, error?: Error) {
  const i18n = () => ({ t: germanT, locale: vue.ref("de") });
  vi.stubGlobal("useI18n", i18n);
  const refresh = vi.fn();
  const component = await loadSfc("app/components/admin/AdminCostReport.vue", {
    modules: { "~~/shared/utils/money": money },
    globals: {
      useI18n: i18n,
      useMoney,
      useAsyncData: async (key: string) => ({
        data: sfcVue.ref(
          key === "admin-provider-costs" ? report : { values: {} },
        ),
        error: sfcVue.ref(error ?? null),
        refresh,
      }),
    },
    render: true,
  });
  const root = mount(
    {
      render: () =>
        sfcVue.h(sfcVue.Suspense, null, {
          default: () => sfcVue.h(component),
        }),
    },
    () => ({}),
    (app) => {
      uiKit(app);
      app.component("RhSegmented", { render: () => null });
      app.component("AdminSpendLimitPanel", {
        props: ["project"],
        setup: (props: unknown) => () => {
          const { project } = props as { project: { name: string } | null };
          return sfcVue.h("aside", project ? `Panel ${project.name}` : "");
        },
      } as Component);
    },
  );
  await settle();
  return {
    root,
    refresh,
    text: () => textOf(root).replace(/\s/g, " "),
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("AdminCostReport", () => {
  it("shows no figures before there is an answer", async () => {
    const page = await open(null);

    expect(page.text()).not.toContain("$");
  });

  it("offers to retry a failed load", async () => {
    const page = await open(null, new Error("down"));

    click(page.root, germanT("cost.confirm.retry"));

    expect(page.refresh).toHaveBeenCalled();
  });

  it("says so while nothing was charged", async () => {
    const page = await open(EMPTY);

    expect(page.text()).toContain(germanT("admin.costs.nothing"));
  });

  it("shows the totals and each project against its limit", async () => {
    const page = await open(REPORT);

    expect(page.text()).toContain("Shop");
    expect(page.text()).toContain("15,00 $");
    expect(page.text()).toContain(germanT("admin.costs.standard"));
    expect(page.text()).toContain("02.12.2026");
    expect(page.text()).toContain("SERP Tracking");
    expect(
      findAll(page.root, (node) => "data-project" in node.props),
    ).toHaveLength(1);
  });

  it("opens the limit panel for the chosen project", async () => {
    const page = await open(REPORT);
    expect(page.text()).not.toContain("Panel");

    click(page.root, germanT("admin.costs.limit"));
    await settle();

    expect(page.text()).toContain("Panel Shop");
  });
});
