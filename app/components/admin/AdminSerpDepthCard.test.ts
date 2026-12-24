/* The admin's SERP depth card: the stored value, another one, and back to the
   instance value. */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as vue from "vue";

import { germanT } from "../../test/locale-t";
import { loadSfc, vue as sfcVue } from "../../test/load-sfc";
import { findAll, mount, settle, textOf } from "../../test/mount";
import { selectKit } from "../../test/select-kit";
import { uiKit } from "../../test/ui-kit";
import * as accountSpend from "~~/shared/utils/account-spend";
import * as money from "~~/shared/utils/money";
import * as serpDepth from "~~/shared/utils/serp-depth";

const URL = "/api/admin/users/u1/serp-depth";

const box = (tag: string) =>
  sfcVue.defineComponent({
    setup:
      (_props, { slots }) =>
      () =>
        sfcVue.h(tag, slots.default?.()),
  });

async function open(own: number | null, refusal?: object) {
  const answer = (value: number | null) => ({
    serpDepth: value,
    instanceSerpDepth: 20,
    effectiveSerpDepth: value ?? 20,
  });
  const fetch = vi.fn(
    async (_url: string, options: { body: { serpDepth: number | null } }) => {
      if (refusal) throw refusal;
      return answer(options.body.serpDepth);
    },
  );
  const toast = { success: vi.fn(), error: vi.fn() };
  const component = await loadSfc(
    "app/components/admin/AdminSerpDepthCard.vue",
    {
      modules: {
        "~~/shared/utils/account-spend": accountSpend,
        "~~/shared/utils/money": money,
        "~~/shared/utils/serp-depth": serpDepth,
      },
      globals: {
        ref: sfcVue.ref,
        watch: sfcVue.watch,
        useI18n: () => ({ t: germanT, locale: vue.ref("de") }),
        useNuxtApp: () => ({ $toast: toast }),
        useFetch: async () => ({
          data: sfcVue.ref(answer(own)),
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
      selectKit(app);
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
    },
  );
  await settle();
  const select = () => findAll(root, (node) => node.tag === "select-stub")[0]!;
  return {
    fetch,
    toast,
    select,
    text: () => textOf(root),
    async pick(value: string) {
      (select().props.onPick as (v: string) => void)(value);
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

const put = (depth: number | null) => [
  URL,
  { method: "PUT", body: { serpDepth: depth } },
];

afterEach(() => vi.unstubAllGlobals());

describe("AdminSerpDepthCard", () => {
  it("names the instance value and every choice", async () => {
    const card = await open(null);

    expect(card.select().props.value).toBe("instance");
    expect(card.text()).toContain("Instanzwert (Top 20)");
    for (const depth of serpDepth.SERP_DEPTH_CHOICES) {
      expect(card.text()).toContain(`Top ${depth}`);
    }
  });

  it("saves another depth", async () => {
    const card = await open(30);
    expect(card.select().props.value).toBe("30");

    await card.pick("50");
    await card.submit();

    expect(card.fetch.mock.calls).toEqual([put(50)]);
    expect(card.toast.success).toHaveBeenCalledWith("SERP-Tiefe gespeichert");
  });

  it("goes back to the instance value", async () => {
    const card = await open(30);

    await card.pick("instance");
    await card.submit();

    expect(card.fetch.mock.calls).toEqual([put(null)]);
  });

  it("says what the planned rankings would cost against the cap", async () => {
    const card = await open(30, {
      statusCode: 422,
      data: {
        data: {
          code: accountSpend.SERP_DEPTH_OVER_LIMIT_CODE,
          plannedUsd: 12.5,
          limitUsd: 10,
        },
      },
    });

    await card.pick("100");
    await card.submit();

    expect(card.toast.error).toHaveBeenCalledWith(
      "SERP-Tiefe nicht gespeichert",
      {
        description: `Nicht geändert: Mit dieser Tiefe kosten die geplanten Rankings ${money.formatUsd(12.5, "de")} im Monat, das Ausgabenlimit ist ${money.formatUsd(10, "de")}.`,
      },
    );
  });
});
