/* The instance's cost limits: only what changed is written, and a stored value
   that does not fit is shown and repaired. */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as vue from "vue";

import { useMoney } from "../../composables/useMoney";
import { germanT } from "../../test/locale-t";
import { loadSfc, vue as sfcVue } from "../../test/load-sfc";
import {
  click,
  findAll,
  mount,
  settle,
  textOf,
  typeInto,
  vModelText,
} from "../../test/mount";
import { uiKit } from "../../test/ui-kit";
import * as accountTracking from "../../utils/account-tracking";
import * as instanceSettings from "../../../shared/utils/instance-settings";

const values = (changes: Record<string, unknown> = {}) => ({
  "spend.instanceDailyUsd": 2,
  "spend.instanceMonthlyUsd": null,
  "spend.projectMonthlyDefaultUsd": null,
  "spend.adhocCeilingPercent": 90,
  "spend.ownersSeeAmounts": true,
  "backlinks.enabled": false,
  "analytics.connectForEveryone": false,
  ...changes,
});

const instance = {
  todayUsd: 0.5,
  dailyLimitUsd: 2,
  monthUsd: 4,
  monthlyLimitUsd: null,
};

async function open({
  stored = { values: values(), invalid: [] as string[] },
  error = null as Error | null,
} = {}) {
  const i18n = () => ({ t: germanT, locale: vue.ref("de") });
  vi.stubGlobal("useI18n", i18n);
  const fetch = vi.fn(async () => stored);
  const component = await loadSfc(
    "app/components/admin/AdminSpendSettings.vue",
    {
      modules: {
        vue: { ...sfcVue, vModelText },
        "~/utils/account-tracking": accountTracking,
        "~~/shared/utils/instance-settings": instanceSettings,
      },
      globals: {
        $fetch: fetch,
        useI18n: i18n,
        useMoney,
        useNuxtApp: () => ({ $toast: { success: vi.fn(), error: vi.fn() } }),
        useAsyncData: async (key: string) => ({
          data: sfcVue.ref(
            key === "admin-spend-today" ? { instance } : error ? null : stored,
          ),
          error: sfcVue.ref(key === "admin-spend-settings" ? error : null),
          refresh: vi.fn(),
        }),
      },
      render: true,
    },
  );
  const root = mount(
    {
      render: () =>
        sfcVue.h(sfcVue.Suspense, null, {
          default: () => sfcVue.h(component),
        }),
    },
    () => ({}),
    uiKit,
  );
  await settle();
  const input = (name: string) =>
    findAll(
      root,
      (node) => node.tag === "input" && node.props.name === name,
    )[0]!;
  return {
    fetch,
    input,
    root,
    text: () => textOf(root).replace(/\s/g, " "),
    save: async () => {
      click(root, germanT("admin.limits.save"));
      await settle();
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("AdminSpendSettings", () => {
  it("shows the stored limits with what today already cost", async () => {
    const card = await open();

    expect(card.input("spend.instanceDailyUsd").props.value).toBe("2,00");
    expect(card.input("spend.instanceMonthlyUsd").props.value).toBe("");
    expect(card.text()).toContain("0,50 $");
    expect(card.text()).not.toContain(germanT("admin.limits.none"));
  });

  it("warns while no limit is set at all", async () => {
    const card = await open({
      stored: {
        values: values({ "spend.instanceDailyUsd": null }),
        invalid: [],
      },
    });

    expect(card.text()).toContain(germanT("admin.limits.none"));
  });

  it("writes only what changed", async () => {
    const card = await open();

    await card.save();
    expect(card.fetch).not.toHaveBeenCalled();

    typeInto(card.input("spend.instanceMonthlyUsd"), "25");
    await settle();
    await card.save();

    expect(card.fetch.mock.calls).toEqual([
      [
        "/api/admin/settings",
        { method: "PATCH", body: { "spend.instanceMonthlyUsd": 25 } },
      ],
    ]);
  });

  it("points out an unusable stored limit and writes over it", async () => {
    const card = await open({
      stored: { values: values(), invalid: ["spend.instanceMonthlyUsd"] },
    });

    expect(card.text()).toContain(germanT("admin.limits.storedInvalidLimit"));
    await card.save();

    expect(card.fetch.mock.calls[0]).toEqual([
      "/api/admin/settings",
      { method: "PATCH", body: { "spend.instanceMonthlyUsd": null } },
    ]);
  });

  it("turns backlink data on", async () => {
    const card = await open();
    const toggle = findAll(
      card.root,
      (node) => node.props["aria-label"] === germanT("admin.limits.backlinks"),
    )[0]!;

    (toggle.props["onUpdate:modelValue"] as (on: boolean) => void)(true);
    await settle();
    await card.save();

    expect(card.fetch.mock.calls).toEqual([
      [
        "/api/admin/settings",
        { method: "PATCH", body: { "backlinks.enabled": true } },
      ],
    ]);
  });

  it("offers to retry a failed load", async () => {
    const card = await open({ error: new Error("down") });

    expect(card.text()).toContain(germanT("admin.limits.loadFailed"));
  });
});
