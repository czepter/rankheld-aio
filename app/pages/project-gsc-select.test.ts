import { describe, expect, it } from "vitest";

import * as gscBackfill from "~~/shared/utils/gsc-backfill";
import * as oauthLocale from "~~/shared/utils/oauth-locale";
import { germanLeftovers } from "~/test/english-screen";
import { loadSfc, vue } from "~/test/load-sfc";
import { englishT } from "~/test/locale-t";
import { findAll, mount, settle, textOf, type TestNode } from "~/test/mount";

const SITES = [
  {
    siteUrl: "sc-domain:example.com",
    permissionLevel: "siteOwner",
    propertyType: "domain",
    verified: true,
  },
  {
    siteUrl: "https://example.com/",
    permissionLevel: "siteNewLevel",
    propertyType: "url-prefix",
    verified: true,
  },
];

type Options = {
  stored?: number | null;
  query?: Record<string, string>;
  fail?: boolean;
};

async function open({ stored = null, query = {}, fail = false }: Options = {}) {
  const posted: Array<{ body: Record<string, unknown> }> = [];
  const toasts: unknown[][] = [];
  const meta: Array<{ title: string }> = [];
  const globals = {
    computed: vue.computed,
    ref: vue.ref,
    watchEffect: vue.watchEffect,
    definePageMeta: (given: { title: string }) => meta.push(given),
    useRoute: () => ({
      params: { project: "p1" },
      query: { connectionId: "7", ...query },
    }),
    useRouter: () => ({ push: async () => {} }),
    useNuxtApp: () => ({
      $toast: {
        success: (...args: unknown[]) => toasts.push(args),
        error: (...args: unknown[]) => toasts.push(args),
      },
    }),
    useI18n: () => ({ t: englishT, locale: vue.ref("en") }),
    useLocalePath: () => (to: string) => to,
    createError: (given: object) => given,
    useRequestHeaders: () => ({}),
    useAsyncData: async () => ({
      data: vue.ref({
        sites: SITES,
        suggestedSiteUrl: null,
        backfillMonths: stored,
      }),
      pending: vue.ref(false),
      error: vue.ref(null),
    }),
    $fetch: async (_url: string, options: (typeof posted)[number]) => {
      posted.push(options);
      if (fail) throw new Error("Deutsche Servermeldung");
    },
  };
  const load = (path: string) =>
    loadSfc(path, {
      modules: {
        "~~/shared/utils/gsc-backfill": gscBackfill,
        "~~/shared/utils/oauth-locale": oauthLocale,
      },
      globals,
      render: true,
    });
  const page = await load("app/pages/project/[project]/gsc-select.vue");
  const parts = {
    AppGscPropertySelectApp: await load(
      "app/components/app/GscPropertySelectApp.vue",
    ),
    AppGscPropertySelectForm: await load(
      "app/components/app/GscPropertySelectForm.vue",
    ),
    AppPrototypePageHeader: await load(
      "app/components/app/PrototypePageHeader.vue",
    ),
  };
  const slot = (tag: string) =>
    vue.defineComponent({
      setup:
        (_props, { slots }) =>
        () =>
          vue.h(tag, slots.default?.()),
    });
  const root = mount(
    { render: () => vue.h(vue.Suspense, null, { default: () => vue.h(page) }) },
    () => ({}),
    (app) => {
      app.config.globalProperties.$t = englishT as never;
      for (const [name, part] of Object.entries(parts)) {
        app.component(name, part);
      }
      // Only a frame around the form, without a script the loader could read.
      app.component("AppGscPropertySelectOnboarding", slot("div"));
      app.component("NuxtLayout", slot("div"));
      app.component("AppWriteOnlyPage", slot("div"));
      app.component("NuxtLink", slot("a"));
      app.component("Button", slot("button"));
      app.component("Icon", { render: () => null });
      app.component(
        "Input",
        vue.defineComponent({
          props: ["modelValue"],
          emits: ["update:modelValue"],
          setup:
            (props, { attrs, emit }) =>
            () =>
              vue.h("input", {
                ...attrs,
                modelValue: props.modelValue,
                "onUpdate:modelValue": (value: string) =>
                  emit("update:modelValue", value),
              }),
        }),
      );
    },
  );
  await settle();
  return { root, posted, toasts, meta };
}

const byId = (root: TestNode, id: string) =>
  findAll(root, (node) => node.props.id === id)[0]!;

const months = (root: TestNode) => byId(root, "backfill-months");

async function submit(root: TestNode) {
  const form = findAll(root, (node) => node.tag === "form")[0]!;
  (form.props.onSubmit as (event: object) => void)({
    preventDefault: () => {},
  });
  await settle();
}

const views: Array<[string, Record<string, string>]> = [
  ["onboarding", { onboarding: "1" }],
  ["settings", { returnTo: "settings-syncs" }],
];

describe.each(views)("GSC property selection in %s", (_name, query) => {
  it.each([
    [null, 16],
    [16, 16],
    [3, 3],
  ])("preselects and sends stored value %s as %i", async (stored, shown) => {
    const { root, posted } = await open({ stored, query });

    expect(months(root).props.modelValue).toBe(shown);
    await submit(root);
    expect(posted[0]!.body.backfillMonths).toBe(shown);
  });

  it("sends a shorter value the user typed", async () => {
    const { root, posted } = await open({ query });

    (months(root).props["onUpdate:modelValue"] as (value: string) => void)("6");
    await settle();
    await submit(root);

    expect(posted[0]!.body.backfillMonths).toBe(6);
  });

  it("names the field as one phrase and describes it with the hint", async () => {
    const { root } = await open({ query });
    const { props } = months(root);
    const textsOf = (ids: unknown) =>
      String(ids)
        .split(" ")
        .map((id) => textOf(byId(root, id)))
        .join(" ");

    expect(textsOf(props["aria-labelledby"])).toBe(
      "Load the last months of data",
    );
    expect(textsOf(props["aria-describedby"])).toBe(
      "The first import can take a while and runs in the background. The newest data arrives first.",
    );
    expect(props.max).toBe(16);
  });

  it("groups the radios and shows no German", async () => {
    const { root, meta } = await open({ query });
    const shown = textOf(root);

    expect(findAll(root, (node) => node.tag === "legend").map(textOf)).toEqual([
      "Property",
    ]);
    expect(shown).toContain("Domain · Owner");
    expect(shown).toContain("URL prefix · siteNewLevel");
    expect(germanLeftovers(shown)).toEqual([]);
    expect(shown).not.toMatch(/backfill/i);
    expect(englishT(meta[0]!.title)).toBe("Select GSC property");
  });

  it("reports a failure without the server text", async () => {
    const { root, toasts } = await open({ query, fail: true });

    await submit(root);

    expect(toasts).toEqual([
      [
        "GSC property could not be connected",
        { description: "Please try again." },
      ],
    ]);
  });
});
