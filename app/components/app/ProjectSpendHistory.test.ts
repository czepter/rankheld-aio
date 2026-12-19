/* The cost history of a project, in units: the period, the columns or the
   running total, and the split by feature. */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as vue from "vue";

import { useMoney } from "../../composables/useMoney";
import { germanT } from "../../test/locale-t";
import { loadSfc } from "../../test/load-sfc";
import { click, findAll, mount, settle, textOf } from "../../test/mount";
import { uiKit } from "../../test/ui-kit";
import * as chart from "../../utils/spend-chart";
import * as money from "~~/shared/utils/money";
import type { ProjectSpendHistory } from "../../../shared/types/spend";

const HISTORY: ProjectSpendHistory = {
  period: "month",
  since: "2026-12-01",
  until: "2026-12-03",
  calls: 32,
  days: [
    { day: "2026-12-01", calls: 10, byFeature: { rank_tracking: 10 } },
    { day: "2026-12-02", calls: 0, byFeature: {} },
    {
      day: "2026-12-03",
      calls: 22,
      byFeature: { rank_tracking: 20, backlinks: 2 },
    },
  ],
  previousDays: [
    { day: "2026-11-01", calls: 25 },
    { day: "2026-11-02", calls: 15 },
    { day: "2026-11-03", calls: 0 },
  ],
  months: [],
  forecast: 300,
  features: [
    { feature: "rank_tracking", calls: 30, previousCalls: 40 },
    { feature: "backlinks", calls: 2, previousCalls: 0 },
  ],
  recordedSince: "2026-12-02",
};

const MONTHS: ProjectSpendHistory = {
  ...HISTORY,
  period: "months",
  since: "2026-10-01",
  calls: 40,
  days: [],
  previousDays: [],
  forecast: null,
  features: [
    { feature: "rank_tracking", calls: 38, previousCalls: 0 },
    { feature: "backlinks", calls: 2, previousCalls: 0 },
  ],
  months: [
    { month: "2026-10", calls: 8, byFeature: { rank_tracking: 8 } },
    {
      month: "2026-12",
      calls: 32,
      byFeature: { rank_tracking: 30, backlinks: 2 },
    },
  ],
  recordedSince: "2026-10-05",
};

async function open({
  history = HISTORY as ProjectSpendHistory | null,
  months = MONTHS as ProjectSpendHistory | null,
  error = null as Error | null,
} = {}) {
  const i18n = () => ({ t: germanT, locale: vue.ref("de") });
  vi.stubGlobal("useI18n", i18n);
  vi.stubGlobal("useMoney", useMoney);
  const refresh = vi.fn();
  const modules = {
    "~~/shared/utils/money": money,
    "~/utils/spend-chart": chart,
  };
  const globals = { useI18n: i18n, useMoney };
  const component = await loadSfc(
    "app/components/app/ProjectSpendHistory.vue",
    {
      modules,
      globals: {
        ...globals,
        /* What the request answers depends on the period that is watched. */
        useAsyncData: (
          _key: unknown,
          _fetch: unknown,
          options: { watch: { value: string }[] },
        ) => ({
          data: vue.computed(() =>
            options.watch[0]!.value === "months" ? months : history,
          ),
          error: vue.ref(error),
          refresh,
        }),
      },
      render: true,
    },
  );
  const bars = await loadSfc("app/components/app/ProjectSpendBars.vue", {
    modules,
    globals,
    render: true,
  });
  const curve = await loadSfc("app/components/app/ProjectSpendCurve.vue", {
    modules,
    globals,
    render: true,
  });
  const segmented = await loadSfc("app/components/rh/RhSegmented.vue", {
    render: true,
  });
  const root = mount(
    component,
    () => ({ projectId: "p" }),
    (app) => {
      uiKit(app);
      app.component("AppProjectSpendBars", bars);
      app.component("AppProjectSpendCurve", curve);
      app.component("RhSegmented", segmented);
    },
  );
  await settle();
  return {
    root,
    refresh,
    text: () => textOf(root).replace(/\s/g, " "),
    has: (match: (props: Record<string, unknown>) => boolean) =>
      findAll(root, (node) => match(node.props)).length > 0,
    /** What each column says to a screen reader. */
    columns: () =>
      findAll(
        root,
        (node) => node.tag === "li" && "aria-label" in node.props,
      ).map((node) => (node.props["aria-label"] as string).replace(/\s/g, " ")),
    curve: () => findAll(root, (node) => node.tag === "polyline"),
    pick: async (label: string) => {
      click(root, label);
      await settle();
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("project cost history", () => {
  it("shows a placeholder until the figures are there", async () => {
    const page = await open({ history: null });

    expect(page.has((props) => "data-loading" in props)).toBe(true);
  });

  it("offers to retry a failed load", async () => {
    const page = await open({ history: null, error: new Error("down") });

    expect(page.text()).toContain(germanT("cost.project.loadFailed"));
    click(page.root, germanT("cost.confirm.retry"));
    expect(page.refresh).toHaveBeenCalled();
  });

  it("shows the units, the same days of the month before, a column per day and the split by feature", async () => {
    const page = await open();

    expect(page.text()).toContain("32 Einheiten");
    expect(page.text()).toContain("Vormonat bis 3.: 40 Einheiten");
    expect(page.columns()).toHaveLength(3);
    expect(page.columns()[2]).toContain("22 Einheiten");
    expect(page.text()).toContain("SERP Tracking");
    expect(page.text()).toContain("Backlinks");
    expect(page.text()).toContain("94 %");
    expect(page.text()).toContain("Aufgezeichnet seit 02.12.2026");
  });

  it("never shows money", async () => {
    const page = await open();

    expect(page.text()).not.toContain("$");
  });

  it("leaves the comparison out when nothing was booked before", async () => {
    const page = await open({
      history: {
        ...HISTORY,
        previousDays: [],
        features: HISTORY.features.map((row) => ({ ...row, previousCalls: 0 })),
      },
    });

    expect(page.text()).not.toContain("Vormonat");
  });

  it("runs the units up over the month, with the month before and the forecast", async () => {
    const page = await open();

    await page.pick(germanT("cost.project.history.cumulative"));

    expect(page.columns()).toHaveLength(0);
    expect(page.curve()).toHaveLength(2);
    expect(page.text()).toContain(germanT("cost.project.history.forecast"));
    expect(page.text()).toContain("300");
    expect(page.text()).toContain("Vormonat 40");
  });

  it("adds the months up in a table of features by month", async () => {
    const page = await open();

    await page.pick(germanT("cost.project.history.months"));

    expect(page.columns()).toHaveLength(2);
    expect(page.text()).toContain("Okt");
    expect(page.text()).toContain("Dez");
    expect(page.text()).toContain(germanT("cost.project.history.whole"));
    expect(page.text()).toContain("40");
    expect(page.text()).toContain("Oktober 2026 bis Dezember 2026");
    /* Running up makes no sense across months. */
    expect(page.text()).not.toContain(
      germanT("cost.project.history.cumulative"),
    );
  });

  it("says so when nothing was booked in the period", async () => {
    const page = await open({
      history: {
        ...HISTORY,
        calls: 0,
        features: [],
        previousDays: [],
        forecast: null,
      },
    });

    expect(page.text()).toContain(germanT("cost.project.history.nothing"));
    expect(page.columns()).toHaveLength(0);
  });
});
