/* The project's cost page: what it says while loading, on failure, with amounts
   and with amounts hidden. */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as vue from "vue";
import type { Component } from "vue";

import { useMoney } from "../composables/useMoney";
import { accountLimitText } from "../utils/account-limit";
import { germanT } from "../test/locale-t";
import { loadSfc } from "../test/load-sfc";
import { click, findAll, mount, settle, textOf } from "../test/mount";
import { uiKit } from "../test/ui-kit";
import * as money from "~~/shared/utils/money";
import type { ProjectSpend } from "../../shared/types/spend";

const SPEND: ProjectSpend = {
  state: "ok",
  scope: null,
  month: "2026-12",
  limitEndsOn: "2027-01-01",
  monthSpentUsd: 3,
  monthLimitUsd: 15,
  adhocCeilingPercent: 90,
  features: [{ feature: "rank_tracking", calls: 312, amountUsd: 3 }],
  accountFreeUsedUp: null,
  skips: [],
};

const HIDDEN: ProjectSpend = {
  ...SPEND,
  monthSpentUsd: null,
  monthLimitUsd: null,
  features: [{ feature: "rank_tracking", calls: 312, amountUsd: null }],
};

const OVERVIEW = {
  budgetUsd: 20,
  amountsVisible: true,
  overBudget: false,
  total: { typicalUsd: 4.2, worstCaseUsd: 6 },
  projects: [],
};

async function open({
  spend = SPEND as ProjectSpend | null,
  error = null as Error | null,
  overview = OVERVIEW as Record<string, unknown>,
} = {}) {
  const i18n = () => ({ t: germanT, locale: vue.ref("de") });
  vi.stubGlobal("useI18n", i18n);
  const refresh = vi.fn();
  const component = await loadSfc(
    "app/pages/project/[project]/settings/costs.vue",
    {
      modules: { "~~/shared/utils/money": money },
      globals: {
        definePageMeta: () => {},
        accountLimitText,
        useRoute: () => ({ params: { project: "p" } }),
        useI18n: i18n,
        useMoney,
        useProjectSpend: () => ({
          data: vue.ref(spend),
          error: vue.ref(error),
          refresh,
        }),
        useAsyncData: () => ({ data: vue.ref(overview), refresh: vi.fn() }),
      },
      render: true,
    },
  );
  const root = mount(
    component,
    () => ({}),
    (app) => {
      uiKit(app);
      app.component("AppProjectSpendHistory", {
        props: ["projectId"],
        setup: (props: unknown) => () =>
          vue.h(
            "section",
            `History ${(props as { projectId: string }).projectId}`,
          ),
      } as Component);
      app.component("AppPlannedBudgetForm", {
        props: ["budgetUsd", "forecastUsd"],
        setup: (props: unknown) => () => {
          const form = props as { budgetUsd: number; forecastUsd: number };
          return vue.h(
            "form",
            `Budget ${form.budgetUsd} / ${form.forecastUsd}`,
          );
        },
      } as Component);
    },
  );
  await settle();
  return {
    root,
    refresh,
    text: () => textOf(root).replace(/\s/g, " "),
    has: (match: (props: Record<string, unknown>) => boolean) =>
      findAll(root, (node) => match(node.props)).length > 0,
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("project cost page", () => {
  it("shows a placeholder until the figures are there", async () => {
    const page = await open({ spend: null });

    expect(page.has((props) => "data-loading" in props)).toBe(true);
    expect(page.text()).not.toContain("$");
  });

  it("offers to retry a failed load", async () => {
    const page = await open({ spend: null, error: new Error("down") });

    expect(page.text()).toContain(germanT("cost.project.loadFailed"));
    click(page.root, germanT("cost.confirm.retry"));
    expect(page.refresh).toHaveBeenCalled();
  });

  it("shows the month against the limit, the tick and the planned budget", async () => {
    const page = await open();

    expect(page.text()).toContain("Dezember 2026");
    expect(page.text()).toContain("3,00 $");
    expect(page.text()).toContain("15,00 $");
    expect(page.text()).toContain("12,00 $");
    expect(page.has((props) => "data-ceiling" in props)).toBe(true);
    expect(page.text()).toContain("Budget 20 / 4.2");
  });

  it("shows units and no money, budget or forecast when amounts are hidden", async () => {
    const page = await open({ spend: HIDDEN });

    expect(page.text()).toContain("312 Einheiten");
    expect(page.text()).not.toContain("$");
    expect(page.text()).not.toContain("Budget 20");
    expect(page.has((props) => "data-ceiling" in props)).toBe(false);
  });

  it("shows the history of the project below the month", async () => {
    const page = await open();

    expect(page.text()).toContain("History p");
  });

  it("names the reached limit and when it ends", async () => {
    const page = await open({
      spend: { ...SPEND, state: "reached", scope: "project_month" },
    });

    expect(page.text()).toContain(germanT("cost.project.reached"));
    expect(page.text()).toContain("01.01.2027");
  });

  it("does not call the added up units of a daily limit keywords", async () => {
    const skip = {
      feature: "rank_tracking",
      units: 312,
      since: "2026-12-10",
    };
    const daily = await open({
      spend: {
        ...SPEND,
        accountFreeUsedUp: null,
        skips: [{ ...skip, scope: "instance_day" }] as ProjectSpend["skips"],
      },
    });
    const monthly = await open({
      spend: {
        ...SPEND,
        accountFreeUsedUp: null,
        skips: [{ ...skip, scope: "project_month" }] as ProjectSpend["skips"],
      },
    });

    expect(daily.text()).not.toContain("312 Keywords");
    expect(monthly.text()).toContain("312 Keywords");
  });

  it("notes a used up account budget while rankings go on", async () => {
    const page = await open({
      spend: { ...SPEND, accountFreeUsedUp: { resumesOn: "2027-01-01" } },
    });

    expect(page.has((props) => "data-account-note" in props)).toBe(true);
    expect(page.text()).toContain(germanT("cost.limit.accountTitle"));
    expect(page.text()).toContain(germanT("cost.limit.accountPlanned"));
    expect(page.text()).toContain("01.01.2027");
  });

  it("names the reached account budget instead of the project's", async () => {
    const page = await open({
      spend: {
        ...SPEND,
        state: "reached",
        scope: "account_month",
        limitEndsOn: null,
      },
    });

    expect(page.text()).toContain(germanT("cost.limit.accountReachedTitle"));
    expect(page.text()).toContain(germanT("cost.limit.accountHelp"));
    expect(page.text()).not.toContain(germanT("cost.project.reached"));
  });

  describe("the account limit", () => {
    const CAP = {
      limitUsd: 2.5,
      spentUsd: 1,
      plannedUsd: null,
      freeUsd: null,
      freeUsedUp: false,
      resumesOn: null,
    };
    const row = (limitSource: string, cuid = "p") => ({
      cuid,
      month: { limitSource },
    });
    const noLimit = { ...HIDDEN, monthLimitUsd: null };

    it("says it applies to an own project without a limit", async () => {
      const page = await open({
        spend: noLimit,
        overview: { ...OVERVIEW, accountSpend: CAP, projects: [row("none")] },
      });

      expect(page.text()).toContain(
        germanT("account.costs.accountLimitApplies"),
      );
    });

    it.each([
      ["the project has a limit", CAP, [row("own")]],
      ["the account has none", null, [row("none")]],
      ["a member opens a project of someone else", CAP, [row("none", "x")]],
    ])("stays out when %s", async (_, accountSpend, projects) => {
      const page = await open({
        spend: noLimit,
        overview: { ...OVERVIEW, accountSpend, projects },
      });

      expect(page.has((props) => "data-account-limit" in props)).toBe(false);
      expect(page.text()).not.toContain("2,50");
    });
  });
});
