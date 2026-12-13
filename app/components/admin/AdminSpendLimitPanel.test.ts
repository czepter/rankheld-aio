/* The side panel that sets one project's monthly limit. */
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
import type { ProviderCostProjectRow } from "../../../shared/types/provider-costs";

const project = (limit: ProviderCostProjectRow["limit"]) =>
  ({
    projectCuid: "abc",
    name: "Shop",
    monthChargedUsd: 3,
    limit,
  }) as ProviderCostProjectRow;

const OWN = project({ limitUsd: 7.5, source: "own" });
const STANDARD = project({ limitUsd: 15, source: "default" });

async function open(row: ProviderCostProjectRow) {
  const i18n = () => ({ t: germanT, locale: vue.ref("de") });
  vi.stubGlobal("useI18n", i18n);
  const fetch = vi.fn(async () => ({}));
  const component = await loadSfc(
    "app/components/admin/AdminSpendLimitPanel.vue",
    {
      modules: {
        vue: { ...sfcVue, vModelText },
        "~/utils/account-tracking": accountTracking,
      },
      globals: {
        $fetch: fetch,
        useI18n: i18n,
        useMoney,
        useNuxtApp: () => ({ $toast: { success: vi.fn(), error: vi.fn() } }),
      },
      render: true,
    },
  );
  const onSaved = vi.fn();
  const root = mount(
    component,
    () => ({ project: row, defaultUsd: 15, onSaved }),
    uiKit,
  );
  const inputs = () => findAll(root, (node) => node.tag === "input");
  const radio = (value: string) =>
    inputs().find(
      (node) => node.props.type === "radio" && node.props.value === value,
    )!;
  const amount = () => inputs().find((node) => node.props.type === "text")!;
  return {
    fetch,
    onSaved,
    radio,
    amount,
    text: () => textOf(root).replace(/\s/g, " "),
    choose: async (value: string) => {
      (radio(value).props.onChange as () => void)();
      await settle();
    },
    save: async () => {
      click(root, germanT("admin.costs.panel.save"));
      await settle();
    },
  };
}

const put = (monthlyUsd: unknown) => [
  "/api/admin/projects/abc/spend-limit",
  { method: "PUT", body: { monthlyUsd } },
];

afterEach(() => vi.unstubAllGlobals());

describe("AdminSpendLimitPanel", () => {
  it("opens on the project's own limit and what it used so far", async () => {
    const panel = await open(OWN);

    expect(panel.radio("own").props.checked).toBe(true);
    expect(panel.amount().props.value).toBe("7,50");
    expect(panel.text()).toContain("3,00 $");
  });

  it("sends a typed amount", async () => {
    const panel = await open(OWN);

    typeInto(panel.amount(), "12,5");
    await panel.save();

    expect(panel.fetch.mock.calls).toEqual([put(12.5)]);
    expect(panel.onSaved).toHaveBeenCalled();
  });

  it("sends `inherit` for the default and null for no limit", async () => {
    const panel = await open(STANDARD);
    expect(panel.radio("standard").props.checked).toBe(true);

    await panel.save();
    await panel.choose("none");
    await panel.save();

    expect(panel.fetch.mock.calls).toEqual([put("inherit"), put(null)]);
  });

  it("does not send an amount it cannot read", async () => {
    const panel = await open(OWN);

    typeInto(panel.amount(), "viel");
    await panel.save();

    expect(panel.fetch).not.toHaveBeenCalled();
    expect(panel.text()).toContain(germanT("admin.costs.panel.invalid"));
  });
});
