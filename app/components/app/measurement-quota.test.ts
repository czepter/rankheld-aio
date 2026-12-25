/* The weekly measurement quota in the UI: the state line, the line before
   saving, the refusal sentence and the refresh after pausing. */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as vue from "vue";

import { useMoney } from "../../composables/useMoney";
import { usePaidAction } from "../../composables/usePaidAction";
import { useProjectSpend } from "../../composables/useProjectSpend";
import { englishT, germanT } from "../../test/locale-t";
import { loadSfc, vue as sfcVue } from "../../test/load-sfc";
import {
  findAll,
  isDisabled,
  mount,
  settle,
  textOf,
  type TestNode,
} from "../../test/mount";
import { uiKit } from "../../test/ui-kit";
import * as accountTracking from "../../utils/account-tracking";
import * as bulkChange from "../../utils/bulk-change";
import { quotaErrorText } from "../../utils/quota-error";
import * as money from "~~/shared/utils/money";

const i18n = () => ({ t: germanT, locale: vue.ref("de") });
const clean = (node: TestNode) => textOf(node).replace(/\s+/g, " ");
const buttons = (root: TestNode) =>
  findAll(root, (node) => node.tag === "button");

afterEach(() => vi.unstubAllGlobals());

const lineComponent = () =>
  loadSfc("app/components/app/MeasurementQuotaLine.vue", {
    globals: { computed: sfcVue.computed, useI18n: i18n },
    render: true,
  });

describe("state line", () => {
  const render = async (quota: unknown) =>
    clean(
      mount(
        await lineComponent(),
        () => ({ quota }),
        (app) => uiKit(app),
      ),
    );

  it("names used and limit", async () => {
    expect(await render({ used: 42, limit: 70 })).toContain(
      "42 von 70 Messungen pro Woche verplant",
    );
  });

  it("shows with nothing planned", async () => {
    expect(await render({ used: 0, limit: 70 })).toContain("0 von 70");
  });

  it("shows nothing without a quota", async () => {
    expect((await render(null)).trim()).toBe("");
  });
});

const check = (over: object = {}) => ({
  used: 42,
  requested: 7,
  after: 49,
  limit: 70,
  free: 28,
  exceeds: false,
  ...over,
});

type Refusal = Record<string, unknown>;

async function bulk(quota: unknown, refuse?: Refusal) {
  const answer = {
    matched: 1,
    budget: null,
    quota,
    estimate: { expectedUsd: 1, maxUsd: 2, units: 1 },
  };
  const fetch = vi.fn(async (url: string) => {
    if (url.endsWith("serp-cost-estimate")) return answer;
    if (refuse) throw { statusCode: 409, data: { data: refuse } };
    return { updated: 1 };
  });
  vi.stubGlobal("$fetch", fetch);
  vi.stubGlobal("useI18n", i18n);
  vi.stubGlobal("useProjectSpend", useProjectSpend);
  vi.stubGlobal("useAsyncData", () => ({
    data: vue.ref(null),
    refresh: async () => {},
  }));
  const globals = {
    $fetch: fetch,
    useI18n: i18n,
    useLocalePath: () => (path: string) => path,
    useMoney,
  };
  const confirm = await loadSfc("app/components/app/PaidActionConfirm.vue", {
    modules: { "~~/shared/utils/money": money },
    globals,
    render: true,
  });
  const component = await loadSfc("app/components/app/KeywordBulkConfirm.vue", {
    modules: {
      "~/composables/usePaidAction": { usePaidAction },
      "~/utils/account-tracking": accountTracking,
      "~/utils/bulk-change": bulkChange,
    },
    globals,
    render: true,
  });
  const root = mount(
    component,
    () => ({
      projectId: "p",
      change: { ids: ["1"], fetchFrequency: "high" },
      rows: [{ active: true, fetchFrequency: "low" }],
    }),
    (app) => {
      uiKit(app);
      app.component("AppPaidActionConfirm", confirm);
    },
  );
  await settle();
  await settle();
  const confirmButton = () =>
    buttons(root).find(
      (node) => textOf(node).trim() === germanT("cost.bulk.confirm"),
    )!;
  return { root, confirmButton };
}

describe("before saving", () => {
  it("shows the usage after the action", async () => {
    const step = await bulk(check());

    expect(clean(step.root)).toContain("Messungen pro Woche");
    expect(clean(step.root)).toContain("49 von 70 verplant");
    expect(clean(step.root)).toContain("+7");
    expect(isDisabled(step.confirmButton())).toBe(false);
  });

  it("disables confirm and names the free measurements when it does not fit", async () => {
    const step = await bulk(check({ requested: 35, after: 77, exceeds: true }));

    expect(clean(step.root)).toContain(
      "Das Kontingent reicht nicht: 35 Messungen pro Woche nötig, 28 frei.",
    );
    expect(isDisabled(step.confirmButton())).toBe(true);
  });

  it("adds no line without a quota", async () => {
    const step = await bulk(null);

    expect(clean(step.root)).not.toContain("Messungen pro Woche");
  });

  it("says why the server refused", async () => {
    const step = await bulk(null, {
      code: "measurement_quota_exceeded",
      used: 69,
      requested: 6,
      limit: 70,
      free: 1,
    });
    const press = step.confirmButton().props.onClick as () => void;
    press();
    await settle();
    await settle();

    expect(clean(step.root)).toContain(
      "Das Kontingent reicht nicht: 6 Messungen pro Woche nötig, 1 frei.",
    );
  });
});

describe("next to the forecast", () => {
  it("shows the quota also with no tracked keyword, and nothing without one", async () => {
    const line = await lineComponent();
    const render = async (quota: unknown) => {
      const component = await loadSfc(
        "app/components/app/SerpCostForecast.vue",
        {
          modules: {
            "~~/shared/utils/serp-cost-estimate": {
              formatUsdEstimate: String,
            },
          },
          globals: {
            computed: sfcVue.computed,
            useI18n: i18n,
            useSerpCostForecast: () => ({
              data: sfcVue.ref({ keywords: 0, total: null, quota }),
            }),
          },
          render: true,
        },
      );
      return clean(
        mount(
          component,
          () => ({ projectId: "p" }),
          (app) => {
            uiKit(app);
            app.component("AppMeasurementQuotaLine", line);
          },
        ),
      ).trim();
    };

    expect(await render({ used: 0, limit: 70 })).toBe(
      "0 von 70 Messungen pro Woche verplant",
    );
    expect(await render(null)).toBe("");
  });
});

describe("refusal sentence", () => {
  const failure = (data: Refusal) => ({ statusCode: 409, data: { data } });

  it("uses the singular and both languages", () => {
    const error = failure({
      code: "measurement_quota_exceeded",
      requested: 1,
      free: 0,
    });

    expect(quotaErrorText(error, germanT)).toContain("1 Messung pro Woche");
    expect(quotaErrorText(error, englishT)).toBe(
      "Not enough quota: 1 measurement per week needed, 0 free.",
    );
  });

  it("names the new owner and no numbers for a transfer", () => {
    const text = quotaErrorText(
      failure({ code: "transfer_quota_exceeded" }),
      germanT,
      "Mara",
    );

    expect(text).toBe(
      "Das Messkontingent von Mara reicht für diese Property nicht.",
    );
  });

  it("leaves other failures alone", () => {
    expect(quotaErrorText(failure({ code: "x" }), germanT)).toBeUndefined();
    expect(quotaErrorText(new Error("x"), germanT)).toBeUndefined();
  });
});

describe("refresh after a write", () => {
  it("rereads the quota after adding, pausing and confirmed changes", () => {
    const page = readFileSync(
      "app/pages/project/[project]/serp-tracking/keywords/index.vue",
      "utf8",
    );

    expect(page).toContain(
      "const refreshQuota = () => refreshNuxtData(serpCostForecastKey(projectId));",
    );
    /* The add dialog, the bulk routes (pausing) and the confirm bar. */
    expect(page.match(/refreshQuota\(\)/g)).toHaveLength(3);
  });
});

describe("quotaErrorText at the account cap", () => {
  const refused = (code: string) => ({ data: { data: { code } } });

  it("says that nothing changed and what helps, without amounts", () => {
    const text = quotaErrorText(
      refused("planned_rankings_over_limit"),
      germanT,
    )!;

    expect(text).toContain("Nichts geändert");
    expect(text).not.toContain("$");
    expect(
      quotaErrorText(refused("planned_rankings_over_limit"), englishT),
    ).toContain("Nothing was changed");
  });

  it("names the new owner of a refused transfer", () => {
    expect(
      quotaErrorText(refused("transfer_spend_exceeded"), germanT, "Kim"),
    ).toBe(
      "Das Monatsbudget von Kim reicht für die geplanten Rankings dieser Property nicht.",
    );
  });
});
