/* The account's cost page: rows with amounts and with units, the account-wide
   budget, and its loading and failure states. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
import * as vue from "vue";
import type { Component } from "vue";

import { useMoney } from "../composables/useMoney";
import { germanT, localeT } from "../test/locale-t";
import { loadSfc, vue as sfcVue } from "../test/load-sfc";
import { click, findAll, mount, settle, textOf } from "../test/mount";
import { uiKit } from "../test/ui-kit";
import * as money from "~~/shared/utils/money";
import type {
  AccountCostOverview,
  AccountProjectCost,
} from "../../shared/utils/account-tracking";

const project = (
  month: Partial<AccountProjectCost["month"]> = {},
  total: AccountProjectCost["total"] = { typicalUsd: 4, worstCaseUsd: 6 },
) =>
  ({
    cuid: "abc",
    name: "Shop",
    total,
    monthlyUnits: 312,
    month: {
      spentUsd: 3,
      units: 140,
      limitUsd: 15,
      limitSource: "own",
      freeLimit: "project",
      limitUsedPercent: 20,
      reached: false,
      reachedScope: null,
      accountTooSmall: false,
      endsOn: null,
      ...month,
    },
  }) as AccountProjectCost;

const overview = (
  changes: Partial<AccountCostOverview> = {},
): AccountCostOverview => ({
  amountsVisible: true,
  budgetUsd: 10,
  pricesAsOf: "2026-12-01",
  total: { typicalUsd: 4, worstCaseUsd: 6 },
  keywords: 3,
  overBudget: false,
  quota: null,
  accountSpend: null,
  projects: [project()],
  ...changes,
});

const HIDDEN = overview({
  amountsVisible: false,
  budgetUsd: null,
  total: null,
  projects: [project({ spentUsd: null, limitUsd: null }, null)],
});

async function open(
  data: AccountCostOverview | null,
  error?: Error,
  locale: "de" | "en" = "de",
  /** Render the real line above the table instead of leaving it unresolved. */
  withLine = false,
) {
  const i18n = () => ({ t: localeT(locale), locale: vue.ref(locale) });
  vi.stubGlobal("useI18n", i18n);
  const refresh = vi.fn();
  const component = await loadSfc("app/pages/account/costs.vue", {
    modules: { "~~/shared/utils/money": money },
    globals: {
      definePageMeta: () => {},
      computed: sfcVue.computed,
      useI18n: i18n,
      useMoney,
      useLocalePath: () => (path: string) => path,
      useFetch: async () => ({
        data: sfcVue.ref(data),
        error: sfcVue.ref(error ?? null),
        refresh,
      }),
    },
    render: true,
  });
  const line = withLine
    ? await loadSfc("app/components/app/AccountSpendLine.vue", {
        modules: { "~~/shared/utils/money": money },
        globals: { computed: sfcVue.computed, useI18n: i18n, useMoney },
        render: true,
      })
    : null;
  /* The page awaits its data, so it needs a suspense boundary. */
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
      app.config.globalProperties.$t = localeT(locale) as never;
      if (line) app.component("AppAccountSpendLine", line);
      app.component("AppAiVisibilityLimitHelp", {
        render: () => sfcVue.h("p", { "data-ask-admin": "" }, "ask the admin"),
      } as Component);
      app.component("AppAccountSettingsShell", {
        setup:
          (_props: unknown, { slots }: { slots: { default?: () => never } }) =>
          () =>
            sfcVue.h("main", slots.default?.()),
      });
      app.component("AppPlannedBudgetForm", {
        props: ["budgetUsd", "forecastUsd"],
        setup: (props: unknown) => () => {
          const form = props as { budgetUsd: number; forecastUsd: number };
          return sfcVue.h(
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
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("account cost page", () => {
  it("passes the account's quota to the state line", async () => {
    const quota = { used: 42, limit: 70 };
    const page = await open(overview({ quota }));

    const line = findAll(
      page.root,
      (node) => node.tag === "AppMeasurementQuotaLine",
    )[0];
    expect(line).toBeDefined();
  });

  it("shows a placeholder while there is no answer", async () => {
    const page = await open(null);

    expect(
      findAll(page.root, (node) => "data-loading" in node.props),
    ).toHaveLength(1);
  });

  it("offers to retry a failed load", async () => {
    const page = await open(null, new Error("down"));

    click(page.root, germanT("cost.confirm.retry"));

    expect(page.refresh).toHaveBeenCalled();
  });

  it("lists each project and puts the budget beside the forecast of all", async () => {
    const page = await open(overview());

    expect(page.text()).toContain("Shop 4,00 $ 3,00 $ 15,00 $");
    expect(page.text()).toContain("Budget 10 / 4");
    expect(findAll(page.root, (node) => node.tag === "a")[0]!.props.href).toBe(
      "/project/abc/settings/costs",
    );
  });

  it("shows units, a share of the limit and no budget when amounts are hidden", async () => {
    const page = await open(HIDDEN);

    expect(page.text()).toContain("Shop 312 140 20 %");
    expect(page.text()).not.toContain("$");
    expect(page.text()).not.toContain("Budget");
  });

  it("names an instance limit once, not as the project's own", async () => {
    const full = project({
      reached: true,
      reachedScope: "instance_day",
      endsOn: "2026-12-12",
    });
    const page = await open(
      overview({ projects: [full, { ...full, cuid: "def", name: "Blog" }] }),
    );

    const notice = germanT("cost.paused.day");
    expect(page.text().split(notice)).toHaveLength(2);
    expect(page.text()).not.toContain("Das Limit von");
  });

  it("says when the budget is exceeded and when a limit is reached", async () => {
    const page = await open(
      overview({
        overBudget: true,
        projects: [
          project({
            reached: true,
            reachedScope: "project_month",
            endsOn: "2027-01-01",
          }),
        ],
      }),
    );

    expect(page.text()).toContain(germanT("account.costs.overBudget"));
    expect(page.text()).toContain("01.01.2027");
    expect(page.text()).toContain(germanT("account.costs.reached"));
  });

  it("says so without a project", async () => {
    const page = await open(overview({ projects: [] }));

    expect(page.text()).toContain(germanT("account.costs.empty"));
  });

  it("passes the account's cap to its line", async () => {
    const page = await open(
      overview({
        accountSpend: {
          limitUsd: 20,
          spentUsd: 5,
          plannedUsd: 10,
          freeUsd: 5,
          freeUsedUp: false,
          resumesOn: null,
          tooSmall: false,
        },
      }),
    );

    const line = findAll(
      page.root,
      (node) => node.tag === "AppAccountSpendLine",
    )[0];
    expect(line).toBeDefined();
  });

  it("names a reached account budget, not the project's limit", async () => {
    const page = await open(
      overview({
        projects: [
          project({
            reached: true,
            reachedScope: "account_month",
            endsOn: null,
          }),
        ],
      }),
    );

    expect(page.text()).toContain(germanT("cost.limit.accountReachedTitle"));
    expect(page.text()).not.toContain("Das Limit von");
  });

  /* RANKH-133 (13): used up, no end by waiting: the way out is a higher limit,
     so the notice says whom to ask, not to pause keywords. */
  it("says whom to ask, not to pause keywords, for a reached cap without an end", async () => {
    const page = await open(
      overview({
        projects: [
          project({
            reached: true,
            reachedScope: "account_month",
            accountTooSmall: false,
            endsOn: null,
          }),
        ],
      }),
    );

    expect(page.text()).toContain(germanT("cost.limit.accountReachedTitle"));
    expect(
      findAll(page.root, (node) => "data-ask-admin" in node.props),
    ).toHaveLength(1);
    expect(page.text()).not.toContain(germanT("cost.limit.accountHelp"));
  });

  it("does not ask an admin when a new month ends the limit", async () => {
    const page = await open(
      overview({
        projects: [
          project({
            reached: true,
            reachedScope: "account_month",
            accountTooSmall: false,
            endsOn: "2027-01-01",
          }),
        ],
      }),
    );

    expect(page.text()).toContain("01.01.2027");
    expect(
      findAll(page.root, (node) => "data-ask-admin" in node.props),
    ).toHaveLength(0);
  });

  it("does not call a cap of 0 $ with nothing spent used up", async () => {
    const page = await open(
      overview({
        projects: [
          project({
            reached: true,
            reachedScope: "account_month",
            accountTooSmall: true,
            endsOn: null,
          }),
        ],
      }),
    );

    expect(page.text()).toContain(germanT("cost.limit.tooSmallTitle"));
    expect(
      findAll(page.root, (node) => "data-ask-admin" in node.props),
    ).toHaveLength(1);
    expect(page.text()).not.toContain(
      germanT("cost.limit.accountReachedTitle"),
    );
    expect(page.text()).not.toContain(germanT("cost.limit.accountHelp"));
  });

  describe("a project without a limit of its own", () => {
    const cap = {
      limitUsd: 2.5,
      spentUsd: 1,
      plannedUsd: null,
      freeUsd: null,
      freeUsedUp: false,
      resumesOn: null,
      tooSmall: false,
    };
    const none = {
      limitSource: "none" as const,
      limitUsd: null,
      freeLimit: "account" as const,
    };

    it.each([
      ["visible", true],
      ["hidden", false],
    ])("says the account limit applies with %s amounts", async (_, shown) => {
      const page = await open(
        overview({
          amountsVisible: shown,
          accountSpend: cap,
          projects: [project(shown ? none : { ...none, spentUsd: null }, null)],
        }),
      );

      expect(page.text()).toContain(
        germanT("account.costs.accountLimitApplies"),
      );
      expect(page.text()).not.toContain(germanT("account.costs.noLimit"));
    });

    it("says no limit without an account limit", async () => {
      const page = await open(
        overview({ projects: [project({ ...none, freeLimit: null })] }),
      );

      expect(page.text()).toContain(germanT("account.costs.noLimit"));
      expect(page.text()).not.toContain(
        germanT("account.costs.accountLimitApplies"),
      );
    });

    it("marks it reached once the account limit is used up", async () => {
      const page = await open(
        overview({
          accountSpend: {
            ...cap,
            limitUsd: 0,
            spentUsd: 0,
            freeUsedUp: true,
            tooSmall: true,
          },
          projects: [
            project({
              ...none,
              reached: true,
              reachedScope: "account_month",
            }),
          ],
        }),
      );

      const cell = findAll(
        page.root,
        (node) => node.props["data-account-limit"] !== undefined,
      )[0]!;
      expect(textOf(cell)).toContain(germanT("account.costs.reached"));
    });
  });

  describe("a limit set beside the account's", () => {
    const hidden = (month: Partial<AccountProjectCost["month"]>) =>
      overview({
        amountsVisible: false,
        budgetUsd: null,
        total: null,
        projects: [project({ spentUsd: null, limitUsd: null, ...month }, null)],
      });

    it.each([
      ["own", "Eigenes Projektlimit", "Own project limit"],
      ["default", "Standardlimit", "Default limit"],
    ] as const)(
      "names the %s project limit beside the bar",
      async (limitSource, german, english) => {
        const data = hidden({ limitSource });

        expect((await open(data)).text()).toContain(`20 % ${german}`);
        expect((await open(data, undefined, "en")).text()).toContain(
          `20 % ${english}`,
        );
      },
    );

    it("replaces the bar when the account limit leaves less", async () => {
      const data = hidden({ freeLimit: "account" });

      const de = await open(data);
      expect(de.text()).toContain("Es gilt dein Kontolimit");
      expect(de.text()).not.toContain("20 %");
      expect((await open(data, undefined, "en")).text()).toContain(
        "Your account limit applies",
      );
    });

    it("keeps the reached mark there", async () => {
      const page = await open(
        hidden({
          freeLimit: "account",
          reached: true,
          reachedScope: "account_month",
        }),
      );

      const cell = findAll(
        page.root,
        (node) => "data-account-limit" in node.props,
      )[0]!;
      expect(textOf(cell)).toContain(germanT("account.costs.reached"));
    });

    it("says it beside the amount of the project limit", async () => {
      const data = overview({
        projects: [project({ freeLimit: "account" })],
      });

      const de = await open(data);
      expect(de.text()).toContain("15,00 $ Es gilt dein Kontolimit");
      expect((await open(data, undefined, "en")).text()).toContain(
        "Your account limit applies",
      );
    });
  });
});

/* RANKH-133: "Es gilt dein Kontolimit" read 3.47:1 (light) and 4.39:1 (dark). */
describe("the account limit hint in the limit column", () => {
  const css = readFileSync(
    resolve(import.meta.dirname, "../assets/css/tailwind.css"),
    "utf8",
  );
  /* The value of `--name` inside the block that starts at `selector`. */
  const token = (selector: ":root" | ".dark", name: string) => {
    const start = css.indexOf(`\n${selector} {`);
    const block = css.slice(start, css.indexOf("\n}", start));
    return /#[0-9a-f]{6}/i.exec(
      new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, "i").exec(block)![0],
    )![0];
  };
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((at) => {
      const channel = parseInt(hex.slice(at, at + 2), 16) / 255;
      return channel <= 0.03928
        ? channel / 12.92
        : ((channel + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (foreground: string, background: string) => {
    const [light, dark] = [luminance(foreground), luminance(background)].sort(
      (a, b) => b - a,
    ) as [number, number];
    return (light + 0.05) / (dark + 0.05);
  };

  it("uses the secondary text colour, not the tertiary one", async () => {
    const page = await open(
      overview({
        projects: [
          project(
            {
              limitSource: "none",
              limitUsd: null,
              freeLimit: "account",
            },
            null,
          ),
        ],
      }),
    );

    const [hint] = findAll(
      page.root,
      (node) => node.props["data-account-limit"] !== undefined,
    );
    const classes = String(hint!.props.class).split(/\s+/);
    expect(classes).toContain("text-fg-2");
    expect(classes).not.toContain("text-fg-3");
  });

  /* The cell sits in a card: its background is `--card`. */
  it.each([":root", ".dark"] as const)(
    "reads at least 4.5:1 against the card in %s, where the tertiary colour did not",
    (selector) => {
      const card = token(selector, "card");
      expect(contrast(token(selector, "rh-muted"), card)).toBeLessThan(4.5);
      expect(contrast(token(selector, "fg-2"), card)).toBeGreaterThanOrEqual(
        4.5,
      );
    },
  );
});

/* RANKH-133 (11b): the line above the table and the notice under it name the
   same reason. */
describe("account cap line and notice", () => {
  const line = (page: Awaited<ReturnType<typeof open>>) =>
    textOf(findAll(page.root, (node) => "aria-live" in node.props)[0]!).replace(
      /\s/g,
      " ",
    );
  const cap = (
    changes: Partial<AccountCostOverview["accountSpend"] & object>,
  ) => ({
    limitUsd: 0,
    spentUsd: 0,
    plannedUsd: 0,
    freeUsd: 0,
    freeUsedUp: true,
    resumesOn: null,
    tooSmall: true,
    ...changes,
  });
  const reachedProject = (changes: Partial<AccountProjectCost["month"]>) =>
    project({
      limitSource: "none",
      limitUsd: null,
      freeLimit: "account",
      reached: true,
      reachedScope: "account_month",
      endsOn: null,
      ...changes,
    });

  it.each([
    ["de", "0,00 $ von 0,00 $", "Das Ausgabenlimit reicht nicht."],
    ["en", "$0.00 of $0.00", "The spend limit is too low."],
  ] as const)(
    "%s: a cap of 0 $ with nothing used says it is too low above and below, never planned or pause",
    async (locale, used, reason) => {
      const page = await open(
        overview({
          accountSpend: cap({}),
          projects: [reachedProject({ accountTooSmall: true })],
        }),
        undefined,
        locale,
        true,
      );

      expect(line(page)).toContain(used);
      expect(line(page)).toContain(reason);
      expect(page.text().split(reason)).toHaveLength(3);
      expect(page.text()).not.toMatch(
        /verplant|fully planned|Pausiere|Pause keywords|verbraucht|used up/,
      );
    },
  );

  it("a cap of 0 $ with 0.50 $ used says used up above and below", async () => {
    const page = await open(
      overview({
        accountSpend: cap({ spentUsd: 0.5, tooSmall: true }),
        projects: [reachedProject({ accountTooSmall: false })],
      }),
      undefined,
      "de",
      true,
    );

    const used = "Das Monatsbudget des Kontos ist verbraucht.";
    expect(line(page)).toContain(used);
    expect(page.text().split(used)).toHaveLength(3);
    expect(page.text()).not.toMatch(/verplant|Pausiere|reicht nicht/);
  });

  it("with hidden amounts the line gives the same reason", async () => {
    const page = await open(
      overview({
        amountsVisible: false,
        accountSpend: cap({ plannedUsd: null, freeUsd: null }),
        projects: [reachedProject({ accountTooSmall: true, spentUsd: null })],
      }),
      undefined,
      "de",
      true,
    );

    expect(line(page)).toContain("Das Ausgabenlimit reicht nicht.");
    expect(page.text()).not.toMatch(/verplant|Pausiere/);
  });

  it("keeps the advice to pause where pausing helps: the planned rankings fill the cap", async () => {
    const page = await open(
      overview({
        accountSpend: cap({
          limitUsd: 5,
          spentUsd: 1,
          plannedUsd: 4,
          freeUsd: 0,
          tooSmall: false,
        }),
        projects: [],
      }),
      undefined,
      "de",
      true,
    );

    expect(line(page)).toContain("4,00 $ für geplante Rankings vorgemerkt");
    expect(line(page)).toContain("Pausiere Keywords");
    expect(line(page)).not.toContain("reicht nicht");
  });
});
