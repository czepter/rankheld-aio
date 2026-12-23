/* The admin's quota card: set, change, remove and refuse a bad value. */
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
import * as quota from "../../../shared/utils/measurement-quota";

const URL = "/api/admin/users/u1/quota";

const box = (tag: string) =>
  sfcVue.defineComponent({
    setup:
      (_props, { slots }) =>
      () =>
        sfcVue.h(tag, slots.default?.()),
  });

async function open(weeklyMeasurements: number | null) {
  const fetch = vi.fn(
    async (
      _url: string,
      options: { body: { weeklyMeasurements: number | null } },
    ) => ({ weeklyMeasurements: options.body.weeklyMeasurements, used: 42 }),
  );
  const toast = { success: vi.fn(), error: vi.fn() };
  const component = await loadSfc("app/components/admin/AdminQuotaCard.vue", {
    modules: { "~~/shared/utils/measurement-quota": quota },
    globals: {
      ref: sfcVue.ref,
      watch: sfcVue.watch,
      useI18n: () => ({ t: germanT, locale: vue.ref("de") }),
      useNuxtApp: () => ({ $toast: toast }),
      useFetch: async () => ({
        data: sfcVue.ref({ weeklyMeasurements, used: 42 }),
        error: sfcVue.ref(null),
        refresh: vi.fn(),
      }),
      $fetch: fetch,
    },
    render: true,
  });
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
    text: () => textOf(root),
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

const put = (weeklyMeasurements: number | null) => [
  URL,
  { method: "PUT", body: { weeklyMeasurements } },
];

afterEach(() => vi.unstubAllGlobals());

describe("AdminQuotaCard", () => {
  it("states the empty rule and the usage, without a remove button", async () => {
    const card = await open(null);

    expect(card.text()).toContain("Leer: unbegrenzt");
    expect(card.text()).toContain("Verplant: 42");
    expect(card.text()).not.toContain("Kontingent entfernen");
  });

  it("sets and changes the quota", async () => {
    const card = await open(null);

    await card.type("70");
    await card.submit();
    await card.type("140");
    await card.submit();

    expect(card.fetch.mock.calls).toEqual([put(70), put(140)]);
    expect(card.toast.success).toHaveBeenCalledWith("Kontingent gespeichert");
  });

  it("removes the quota", async () => {
    const card = await open(70);

    click(card.root, "Kontingent entfernen");
    await settle();

    expect(card.fetch.mock.calls).toEqual([put(null)]);
    expect(card.input().props.value).toBe("");
    expect(card.text()).not.toContain("Kontingent entfernen");
  });

  it.each(["-1", "1,5", "1.5", "abc", "1000001"])(
    "refuses %s",
    async (value) => {
      const card = await open(null);

      await card.type(value);
      await card.submit();

      expect(card.text()).toContain("Ganze Zahl von 0 bis 1.000.000 eingeben.");
      expect(card.fetch).not.toHaveBeenCalled();
    },
  );
});
