/* The confirm step of the bulk actions: what is asked for, what is sent and when
   nothing is shown at all. */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as vue from "vue";

import { useMoney } from "../../composables/useMoney";
import { usePaidAction } from "../../composables/usePaidAction";
import { useProjectSpend } from "../../composables/useProjectSpend";
import { germanT } from "../../test/locale-t";
import { loadSfc } from "../../test/load-sfc";
import {
  click,
  findAll,
  isDisabled,
  mount,
  settle,
  textOf,
} from "../../test/mount";
import { uiKit } from "../../test/ui-kit";
import * as accountTracking from "../../utils/account-tracking";
import * as bulkChange from "../../utils/bulk-change";
import * as money from "~~/shared/utils/money";

const ROWS = [
  { active: true, fetchFrequency: "low" as const },
  { active: true, fetchFrequency: "low" as const },
];

const change = { ids: ["1", "2"], fetchFrequency: "high" as const };

const quote = (
  expectedUsd: number | null,
  budget: Record<string, unknown> | null = null,
) => ({
  matched: 2,
  budget,
  estimate: {
    expectedUsd,
    maxUsd: expectedUsd === null ? null : expectedUsd * 2,
    units: 52,
  },
});

async function open(
  answer: ReturnType<typeof quote>,
  props: bulkChange.BulkChange = change,
) {
  const i18n = () => ({ t: germanT, locale: vue.ref("de") });
  const fetch = vi.fn(async (url: string, _options?: unknown) =>
    url.endsWith("serp-cost-estimate") ? answer : { updated: 2 },
  );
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
  const onDone = vi.fn();
  const root = mount(
    component,
    () => ({ projectId: "p", change: props, rows: ROWS, onDone }),
    (app) => {
      uiKit(app);
      app.component("AppPaidActionConfirm", confirm);
    },
  );
  await settle();
  await settle();
  const sent = () =>
    fetch.mock.calls.filter(([url]) => !url.endsWith("serp-cost-estimate"));
  return {
    root,
    onDone,
    sent,
    text: () => textOf(root).replace(/\s/g, " "),
    press: async (label: string) => {
      click(root, label);
      await settle();
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("KeywordBulkConfirm", () => {
  const confirmLabel = germanT("cost.bulk.confirm");

  /* The bulk routes buy nothing and take no price consent: the body is the
     change itself. */
  it("shows the price first and then sends the change", async () => {
    const step = await open(quote(1.2));

    expect(step.text()).toContain("1,20 $");
    expect(step.sent()).toEqual([]);
    await step.press(confirmLabel);

    expect(step.sent()).toEqual([
      [
        "/api/projects/p/tracked-keywords/bulk-frequency",
        { method: "POST", body: change },
      ],
    ]);
    expect(step.onDone).toHaveBeenCalledWith(2, change);
  });

  it("shows measurements instead of money when amounts are hidden", async () => {
    const step = await open(quote(null));

    expect(step.text()).not.toContain("$");
    await step.press(confirmLabel);

    expect(step.sent()[0]![1]).toEqual({ method: "POST", body: change });
  });

  it("uses the reactivation route for reactivated keywords", async () => {
    const reactivate = { ids: ["1"], active: true as const };
    const step = await open(quote(1.2), reactivate);

    await step.press(confirmLabel);

    expect(step.sent()[0]![0]).toBe(
      "/api/projects/p/tracked-keywords/bulk-active",
    );
  });

  it("warns above the planned budget and still confirms", async () => {
    const step = await open(
      quote(1.2, {
        limitUsd: 5,
        forecastBeforeUsd: 4,
        forecastAfterUsd: 5.2,
        exceeds: true,
      }),
    );

    const button = findAll(step.root, (node) => node.tag === "button").find(
      (node) => textOf(node) === confirmLabel,
    )!;
    expect(isDisabled(button)).toBe(false);
    expect(step.text()).toContain(germanT("cost.budgetOver"));
  });
});
