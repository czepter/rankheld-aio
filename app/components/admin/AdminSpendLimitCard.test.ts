/* The admin's spend limit card: set with comma or dot, remove, refuse a bad
   value, and leave the quota card alone. */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as vue from "vue";

import { germanT } from "../../test/locale-t";
import { loadSfc, vue as sfcVue } from "../../test/load-sfc";
import {
  click,
  findAll,
  mount,
  settle,
  textOf,
  typeInto,
} from "../../test/mount";
import { uiKit } from "../../test/ui-kit";
import * as money from "~~/shared/utils/money";

const URL = "/api/admin/users/u1/spend-limit";

const box = (tag: string) =>
  sfcVue.defineComponent({
    setup:
      (_props, { slots }) =>
      () =>
        sfcVue.h(tag, slots.default?.()),
  });

async function open(monthlySpendUsd: number | null) {
  const usage = { spentUsd: 3.5, remainingPlannedUsd: 2 };
  const fetch = vi.fn(
    async (
      _url: string,
      options: { body: { monthlySpendUsd: number | null } },
    ) => ({ monthlySpendUsd: options.body.monthlySpendUsd, ...usage }),
  );
  const toast = { success: vi.fn(), error: vi.fn() };
  const component = await loadSfc(
    "app/components/admin/AdminSpendLimitCard.vue",
    {
      modules: { "~~/shared/utils/money": money },
      globals: {
        ref: sfcVue.ref,
        watch: sfcVue.watch,
        useI18n: () => ({ t: germanT, locale: vue.ref("de") }),
        useNuxtApp: () => ({ $toast: toast }),
        useFetch: async () => ({
          data: sfcVue.ref({ monthlySpendUsd, ...usage }),
          error: sfcVue.ref(null),
          refresh: vi.fn(),
        }),
        $fetch: fetch,
      },
      render: true,
    },
  );
  const root = mount(
    {
      render: () =>
        sfcVue.h(sfcVue.Suspense, null, {
          default: () => sfcVue.h(component, { userId: "u1" }),
        }),
    },
    () => ({}),
    (app) => {
      uiKit(app);
      for (const name of [
        "Card",
        "CardHeader",
        "CardTitle",
        "CardContent",
        "CardFooter",
        "Field",
        "FieldLabel",
      ]) {
        app.component(name, box("div"));
      }
      app.component("Button", box("button"));
      app.component("Input", {
        props: { modelValue: { type: String, default: "" } },
        emits: ["update:modelValue"],
        setup:
          (
            props: { modelValue?: string },
            { emit }: { emit: (name: "update:modelValue", v: string) => void },
          ) =>
          () =>
            sfcVue.h("input", {
              value: props.modelValue,
              "onUpdate:modelValue": (value: string) =>
                emit("update:modelValue", value),
            }),
      });
    },
  );
  await settle();
  const input = () => findAll(root, (node) => node.tag === "input")[0]!;
  return {
    root,
    fetch,
    toast,
    input,
    text: () => textOf(root).replace(/\s/g, " "),
    async type(value: string) {
      typeInto(input(), value);
      await settle();
    },
    async submit() {
      const form = findAll(root, (node) => node.tag === "form")[0]!;
      (form.props.onSubmit as (event: object) => void)({
        preventDefault: () => {},
      });
      await settle();
    },
  };
}

const put = (monthlySpendUsd: number | null) => [
  URL,
  { method: "PUT", body: { monthlySpendUsd } },
];

afterEach(() => vi.unstubAllGlobals());

describe("AdminSpendLimitCard", () => {
  it("states the empty rule, used and planned, without a remove button", async () => {
    const card = await open(null);

    expect(card.text()).toContain("Leer: unbegrenzt");
    expect(card.text()).toContain("Verwendet: 3,50 $, vorgemerkt: 2,00 $");
    expect(card.text()).not.toContain("Limit entfernen");
  });

  it("shows the stored limit with a comma", async () => {
    expect((await open(12.5)).input().props.value).toBe("12,5");
  });

  it("takes a comma and a dot", async () => {
    const card = await open(null);

    await card.type("12,50");
    await card.submit();
    await card.type("0.75");
    await card.submit();

    expect(card.fetch.mock.calls).toEqual([put(12.5), put(0.75)]);
    expect(card.toast.success).toHaveBeenCalledWith(
      "Ausgabenlimit gespeichert",
    );
  });

  it("removes the limit", async () => {
    const card = await open(20);

    click(card.root, "Limit entfernen");
    await settle();

    expect(card.fetch.mock.calls).toEqual([put(null)]);
    expect(card.input().props.value).toBe("");
  });

  it("saves an emptied field as unlimited", async () => {
    const card = await open(20);

    await card.type("");
    await card.submit();

    expect(card.fetch.mock.calls).toEqual([put(null)]);
  });

  it.each(["-1", "1,234", "1.000,50", "abc", "1000000,01"])(
    "refuses %s",
    async (value) => {
      const card = await open(null);

      await card.type(value);
      await card.submit();

      expect(card.text()).toContain("mit höchstens 2 Nachkommastellen");
      expect(card.fetch).not.toHaveBeenCalled();
    },
  );
});
