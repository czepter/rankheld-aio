/* Adding keywords is paid: nothing is created before the confirm step, and the
   request carries the shown ceiling. */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as vue from "vue";

import { useMoney } from "../../composables/useMoney";
import { useAddKeywordsPaid } from "../../composables/useAddKeywordsPaid";
import { useProjectSpend } from "../../composables/useProjectSpend";
import { germanT } from "../../test/locale-t";
import { loadSfc, vue as sfcVue } from "../../test/load-sfc";
import {
  click,
  findAll,
  isDisabled,
  mount,
  settle,
  textOf,
  typeInto,
  vModelText,
} from "../../test/mount";
import { uiKit } from "../../test/ui-kit";
import * as accountTracking from "../../utils/account-tracking";
import * as money from "../../utils/money";
import * as frequency from "../../../shared/utils/serp-fetch-frequency";

const quote = ({ hidden = false, exceeds = false } = {}) => ({
  newKeywords: 2,
  alreadyTracked: 0,
  operatorKeywords: 0,
  monthly: hidden ? null : { typicalUsd: 1.5, worstCaseUsd: 2 },
  budget: exceeds
    ? {
        limitUsd: 5,
        forecastBeforeUsd: 4,
        forecastAfterUsd: 5.5,
        exceeds: true,
      }
    : null,
  estimate: {
    expectedUsd: hidden ? null : 0.004,
    maxUsd: hidden ? null : 0.012,
    units: 2,
    assumptions: [{ key: "retries", params: { count: 2 } }],
  },
});

async function open(answer = quote()) {
  const i18n = () => ({ t: germanT, locale: vue.ref("de") });
  const fetch = vi.fn(async (url: string, _options?: unknown) =>
    url.endsWith("serp-cost-estimate") ? answer : { created: 2 },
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
    useMoney,
    useNuxtApp: () => ({ $toast: { success: vi.fn() } }),
    useAccountTracking: () => ({ data: sfcVue.ref(null) }),
    useProjectSpend: () => ({ data: sfcVue.ref(null) }),
    useAsyncData: async () => ({ data: sfcVue.ref(null) }),
  };
  const sfc = { ...sfcVue, vModelText };
  const confirm = await loadSfc("app/components/app/PaidActionConfirm.vue", {
    modules: { vue: sfc, "~/utils/money": money },
    globals,
    render: true,
  });
  const dialog = await loadSfc("app/components/app/TrackKeywordDialog.vue", {
    modules: {
      vue: sfc,
      "~/composables/useAddKeywordsPaid": { useAddKeywordsPaid },
      "~/utils/account-tracking": accountTracking,
      "~~/shared/utils/serp-fetch-frequency": frequency,
    },
    globals,
    render: true,
  });
  const addConfirm = await loadSfc(
    "app/components/app/AddKeywordsConfirm.vue",
    { modules: { vue: sfc }, globals, render: true },
  );
  const onTracked = vi.fn();
  const root = mount(
    {
      render: () =>
        sfcVue.h(sfcVue.Suspense, null, {
          default: () => sfcVue.h(dialog, { projectId: "p", onTracked }),
        }),
    },
    () => ({}),
    (app) => {
      uiKit(app);
      app.component("AppPaidActionConfirm", confirm);
      app.component("AppAddKeywordsConfirm", addConfirm);
      for (const name of [
        "Dialog",
        "DialogTrigger",
        "DialogContent",
        "DialogHeader",
        "DialogTitle",
        "DialogFooter",
        "Select",
        "SelectTrigger",
        "SelectValue",
        "SelectContent",
        "SelectItem",
        "AppSerpLocationPicker",
        "AppBudgetExceededNotice",
      ]) {
        app.component(name, {
          setup:
            (
              _props: unknown,
              { slots }: { slots: { default?: () => never } },
            ) =>
            () =>
              sfcVue.h("div", slots.default?.()),
        });
      }
      app.component("Button", {
        setup:
          (_props: unknown, { slots }: { slots: { default?: () => never } }) =>
          () =>
            sfcVue.h("button", slots.default?.()),
      });
    },
  );
  await settle();

  const text = () => textOf(root).replace(/\s/g, " ");
  const textarea = () => findAll(root, (node) => node.tag === "textarea")[0]!;
  /* "Für 0,02 $ hinzufügen", or the verb alone without amounts. */
  const confirmButton = () =>
    findAll(root, (node) => node.tag === "button").find((node) =>
      /^(Für .* hinzufügen|Hinzufügen)$/.test(textOf(node).replace(/\s/g, " ")),
    )!;
  const next = async () => {
    typeInto(textarea(), "a\nb");
    await settle();
    click(root, germanT("cost.add.next"));
    await settle();
  };
  const confirmNow = async () => {
    const button = confirmButton();
    expect(isDisabled(button)).toBe(false);
    (button.props.onClick as () => void)();
    await settle();
  };
  const creates = () =>
    fetch.mock.calls.filter(([url]) => url.endsWith("/tracked-keywords"));
  return { text, next, confirmNow, confirmButton, creates, onTracked, fetch };
}

afterEach(() => vi.unstubAllGlobals());

describe("TrackKeywordDialog", () => {
  it("prices the keywords first and creates them with the shown ceiling", async () => {
    const dialog = await open();

    await dialog.next();

    expect(dialog.creates()).toEqual([]);
    expect(dialog.fetch.mock.calls[0]![1]).toMatchObject({
      method: "POST",
      body: { action: "add", keywords: ["a", "b"] },
    });
    expect(dialog.text()).toContain("0,004 $");
    await dialog.confirmNow();

    expect(dialog.creates()).toHaveLength(1);
    expect(dialog.creates()[0]![1]).toMatchObject({
      method: "POST",
      body: { keywords: ["a", "b"], maxCostUsd: 0.012 },
    });
    expect(dialog.onTracked).toHaveBeenCalled();
  });

  it("shows measurements and sends no amount when amounts are hidden", async () => {
    const dialog = await open(quote({ hidden: true }));

    await dialog.next();

    expect(dialog.text()).not.toContain("$");
    expect(dialog.text()).toContain("Einheiten");
    await dialog.confirmNow();

    expect(dialog.creates()[0]![1]).toMatchObject({
      body: { keywords: ["a", "b"] },
    });
    expect(dialog.creates()[0]![1]).not.toHaveProperty("body.maxCostUsd");
  });

  it("does not offer to confirm above the planned budget", async () => {
    const dialog = await open(quote({ exceeds: true }));

    await dialog.next();

    expect(isDisabled(dialog.confirmButton())).toBe(true);
    expect(dialog.creates()).toEqual([]);
  });
});
