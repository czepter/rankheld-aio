/* The cost history of a project: the period, the bars and the split by
   feature, with amounts and with amounts hidden. */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as vue from "vue";

import { useMoney } from "../../composables/useMoney";
import { germanT } from "../../test/locale-t";
import { loadSfc } from "../../test/load-sfc";
import { click, findAll, mount, settle, textOf } from "../../test/mount";
import { uiKit } from "../../test/ui-kit";
import * as money from "../../utils/money";
import type { ProjectSpendHistory } from "../../../shared/types/spend";

const HISTORY: ProjectSpendHistory = {
  period: "month",
  since: "2026-12-01",
  until: "2026-12-03",
  amountsVisible: true,
  totalUsd: 0.8,
  calls: 32,
  cachedCalls: 6,
  previous: { totalUsd: 0.4, calls: 40 },
  days: [
    { day: "2026-12-01", usd: 0.1, calls: 10 },
    { day: "2026-12-02", usd: 0, calls: 0 },
    { day: "2026-12-03", usd: 0.7, calls: 22 },
  ],
  features: [
    { feature: "backlinks", calls: 2, cachedCalls: 0, amountUsd: 0.5 },
    { feature: "rank_tracking", calls: 30, cachedCalls: 6, amountUsd: 0.3 },
  ],
  recordedSince: "2026-12-02",
};

const HIDDEN: ProjectSpendHistory = {
  ...HISTORY,
  amountsVisible: false,
  totalUsd: null,
  previous: { totalUsd: null, calls: 40 },
  days: HISTORY.days.map((day) => ({ ...day, usd: null })),
  features: HISTORY.features.map((row) => ({ ...row, amountUsd: null })),
};

async function open({
  history = HISTORY as ProjectSpendHistory | null,
  error = null as Error | null,
} = {}) {
  const i18n = () => ({ t: germanT, locale: vue.ref("de") });
  vi.stubGlobal("useI18n", i18n);
  const refresh = vi.fn();
  const component = await loadSfc(
    "app/components/app/ProjectSpendHistory.vue",
    {
      modules: { "~/utils/money": money },
      globals: {
        useI18n: i18n,
        useMoney,
        useAsyncData: () => ({
          data: vue.ref(history),
          error: vue.ref(error),
          refresh,
        }),
      },
      render: true,
    },
  );
  const root = mount(
    component,
    () => ({ projectId: "p" }),
    (app) => uiKit(app),
  );
  await settle();
  return {
    root,
    refresh,
    text: () => textOf(root).replace(/\s/g, " "),
    has: (match: (props: Record<string, unknown>) => boolean) =>
      findAll(root, (node) => match(node.props)).length > 0,
    titles: () =>
      findAll(root, (node) => "title" in node.props && node.tag === "li").map(
        (node) => (node.props.title as string).replace(/\s/g, " "),
      ),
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

  it("shows the total, the month before, a bar per day and the split by feature", async () => {
    const page = await open();

    expect(page.text()).toContain("0,80 $");
    expect(page.text()).toContain("Vormonat 0,40 $");
    expect(page.text()).toContain("32 Abrufe");
    expect(page.text()).toContain("6 aus dem Cache");
    expect(page.titles()).toHaveLength(3);
    expect(page.titles()[2]).toContain("0,70 $");
    expect(page.text()).toContain("Backlinks");
    expect(page.text()).toContain("63 %");
    expect(page.text()).toContain("Aufgezeichnet seit 02.12.2026");
  });

  it("shows units and no money while amounts are hidden", async () => {
    const page = await open({ history: HIDDEN });

    expect(page.text()).toContain("32 Einheiten");
    expect(page.text()).not.toContain("$");
    expect(page.text()).not.toContain(germanT("cost.project.history.amount"));
    expect(page.titles()[2]).toContain("22 Abrufe");
  });

  it("says so when nothing was booked in the period", async () => {
    const page = await open({
      history: { ...HISTORY, features: [], calls: 0, previous: null },
    });

    expect(page.text()).toContain(germanT("cost.project.history.nothing"));
    expect(page.titles()).toHaveLength(0);
  });
});
