import { describe, expect, it } from "vitest";

import * as brandRuleExplain from "../utils/brand-rule-explain";
import * as localeTagUtils from "../utils/locale-tag";
import * as sectionStateUtils from "../utils/section-state";
import * as brandMatch from "../../shared/utils/brand-match";
import type {
  BrandRulePreviewResponse,
  BrandRulesResponse,
} from "../../shared/types/gsc-brand";
import { loadSfc, renderToString, vue } from "../test/load-sfc";
import { germanLeftovers } from "../test/english-screen";
import { englishT, germanT } from "../test/locale-t";

const pagePath = "app/pages/project/[project]/settings/brand.vue";

const saved: BrandRulesResponse = {
  terms: ["Beispiel-Studio", "beispiel"],
  rules: [
    { effect: "brand", mode: "contains", term: "anna weber" },
    { effect: "not_brand", mode: "contains", term: "foto beispiel" },
  ],
  hasBrandTerms: true,
};

const preview: BrandRulePreviewResponse = {
  queries: Array.from({ length: 10 }, (_, index) => ({
    query: index === 0 ? "anna weber fotografie" : `beispiel ${index}`,
    clicks: 300 - index,
    impressions: 1000,
  })),
  matchedQueries: 412,
  matchedShare: 0.38,
  ruleMatches: [6, 1],
  window: { startDate: "2026-11-12", endDate: "2026-12-09" },
};

type Sent = { method?: string; body?: unknown };

async function mount(
  rules: BrandRulesResponse | null = saved,
  {
    render = true,
    status = "success",
    previewStatus = status,
    locale = "de",
  } = {},
) {
  const t = locale === "en" ? englishT : germanT;
  const sent: { url: string; options: Sent }[] = [];
  const toasts: string[] = [];
  const globals = {
    ref: vue.ref,
    computed: vue.computed,
    watch: vue.watch,
    nextTick: vue.nextTick,
    definePageMeta: () => {},
    useHead: () => {},
    useRoute: () => ({ params: { project: "c1" } }),
    useI18n: () => ({ t, locale: vue.ref(locale) }),
    useNuxtApp: () => ({
      $toast: {
        success: (text: string) => toasts.push(text),
        error: (text: string) => toasts.push(text),
      },
    }),
    $fetch: async (url: string, options: Sent = {}) => {
      sent.push({ url, options });
      return url.endsWith("/preview") ? preview : saved;
    },
    useAsyncData: async (key: string, load: () => Promise<unknown>) => {
      const isPreview = key.startsWith("brand-rules-preview");
      return {
        data: vue.ref(isPreview ? await load() : rules),
        status: vue.ref(isPreview ? previewStatus : status),
      };
    },
  };
  const modules = {
    "@vueuse/core": { useDebounceFn: (run: () => void) => run },
    "~/utils/brand-rule-explain": brandRuleExplain,
    "~/utils/locale-tag": localeTagUtils,
    "~/utils/section-state": sectionStateUtils,
    "~~/shared/utils/brand-match": brandMatch,
  };
  const Page = (await loadSfc(pagePath, {
    modules,
    globals,
    render,
  })) as { setup: (...args: unknown[]) => Promise<Record<string, never>> };

  let bindings: Record<string, unknown> = {};
  const app = vue.createSSRApp(
    render
      ? {
          render: () =>
            vue.h(vue.Suspense, null, {
              default: () => vue.h(Page as never),
            }),
        }
      : {
          async setup() {
            bindings = await Page.setup(
              {},
              { expose: () => {}, emit: () => {}, attrs: {}, slots: {} },
            );
            return () => null;
          },
        },
  );
  if (render) {
    app.config.globalProperties.$t = t as never;
    const card = await loadSfc("app/components/rh/RhCard.vue", {
      render: true,
    });
    app.component("RhCard", card);
    const slot =
      (tag: string, ...shown: string[]) =>
      (
        props: Record<string, unknown>,
        { slots }: { slots: { default?: () => unknown } },
      ) =>
        vue.h(tag, [
          ...shown.map((name) => String(props[name] ?? "")),
          slots.default?.() as never,
        ]);
    app.component("RhButton", slot("button"));
    app.component("RhSearchField", slot("input", "label"));
    app.component("Select", slot("select-stub", "modelValue"));
    for (const name of [
      "SelectTrigger",
      "SelectValue",
      "SelectContent",
      "SelectItem",
    ]) {
      app.component(name, () => null);
    }
    app.component("Icon", () => null);
  }
  const html = await renderToString(app);
  return { html, bindings, sent, toasts };
}

describe("Markenregeln in English", () => {
  it("shows the page without a German word", async () => {
    const english: BrandRulesResponse = {
      terms: ["Example Studio", "example"],
      rules: [{ effect: "brand", mode: "contains", term: "jane doe" }],
      hasBrandTerms: true,
    };
    const { html } = await mount(english, { locale: "en" });

    expect(html).toContain("38%");
    expect(html).toContain("412");
    expect(germanLeftovers(html)).toEqual([]);
  });
});

describe("Markenregeln", () => {
  it("lists name, rules with their matches, and the preview with reasons", async () => {
    const { html } = await mount();

    expect(html).toContain("Name und Varianten");
    expect(html).toContain("Beispiel-Studio");
    expect(html).toContain("2 von 50");
    expect(html).toContain("„Nicht-Marke“ gewinnt gegen „Marke“.");
    expect(html).toContain('value="anna weber"');
    expect(html).toContain("6 Suchanfragen");
    expect(html).toContain("1 Suchanfrage<");
    expect(html).toContain("Suchanfrage prüfen");
    expect(html).toContain("412");
    expect(html).toContain("38 %");
    expect(html).toContain("Regel 1");
    expect(html).toContain("Variante „beispiel“");
    expect(html).toContain(
      "8 von 10 Suchanfragen mit den meisten Klicks der letzten 28 Tage",
    );
    expect(html).toContain("Alle 10 anzeigen");
  });

  it("offers only the brand name while there is nothing to split by", async () => {
    const { html } = await mount({
      terms: [],
      rules: [],
      hasBrandTerms: false,
    });

    expect(html).toContain("Ohne Markenname gibt es keine Aufteilung");
    expect(html).toContain("Markennamen eintragen");
    expect(html).not.toContain("Vorschau");
  });

  it("hides the name card without a brand name and keeps the rules", async () => {
    const { html } = await mount({ ...saved, terms: [] });

    expect(html).not.toContain("Name und Varianten");
    expect(html).toContain("Markenregeln");
  });

  it("says loading while the rules are on the way", async () => {
    const { html } = await mount(null, { status: "pending" });

    expect(html).toContain("Lädt …");
    expect(html).not.toContain("Speichern");
  });

  it("keeps the preview on screen while the next one is on the way", async () => {
    const { html } = await mount(saved, { previewStatus: "pending" });

    expect(html).toContain("412");
    expect(html).not.toContain("Lädt …");
  });

  it("previews the filled rules and saves them without empty rows", async () => {
    const { bindings, sent, toasts } = await mount(saved, { render: false });
    const page = bindings as unknown as {
      addRule: () => Promise<void>;
      save: () => Promise<void>;
      probe: { value: string };
      verdict: { value: { head: string; text: string } };
    };

    expect(sent[0]).toMatchObject({
      url: "/api/projects/c1/brand-rules/preview",
      options: { method: "POST", body: { rules: saved.rules } },
    });

    await page.addRule();
    await page.save();
    expect(sent.at(-1)).toMatchObject({
      url: "/api/projects/c1/brand-rules",
      options: { method: "PUT" },
    });
    expect(sent.at(-1)!.options.body).toEqual({ rules: saved.rules });
    expect(toasts).toEqual(["Markenregeln gespeichert"]);

    page.probe.value = "bewerbungsfoto beispiel";
    expect(page.verdict.value).toEqual({
      head: "Nicht-Marke.",
      text: "Regel 2 „foto beispiel“ gewinnt gegen die Variante „beispiel“.",
    });
  });
});
