/* Test-only: renders a page or component with the English texts. Its imports
   are the real modules, every child component is a stub that prints what it was
   handed, so the output holds every word the screen passes on. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "vue/compiler-sfc";
import { loadSfc, renderToString, vue } from "./load-sfc";
import { englishT, germanT } from "./locale-t";

const IMPORT_SOURCE =
  /^import\s+(?!type\s)[\s\S]*?\s+from\s+["']([^"']+)["']/gm;

/** `~/x` is the app, `~~/x` the repository root; packages stay as they are. */
const fileOf = (source: string) =>
  source.startsWith("~~/")
    ? resolve(process.cwd(), `${source.slice(3)}.ts`)
    : source.startsWith("~/")
      ? resolve(process.cwd(), "app", `${source.slice(2)}.ts`)
      : source;

async function modulesOf(script: string, stubs: Record<string, unknown>) {
  const sources = [...script.matchAll(IMPORT_SOURCE)].map((found) => found[1]!);
  const entries = await Promise.all(
    sources.map(async (source) => [
      source,
      source === "vue"
        ? vue
        : (stubs[source] ?? (await import(/* @vite-ignore */ fileOf(source)))),
    ]),
  );
  return Object.fromEntries(entries) as Record<string, unknown>;
}

const SHOWN_SLOTS = [
  "default",
  "actions",
  "chips",
  "chip",
  "note",
  "table",
  "footer",
  "meter",
];

/* What a form field hands its slot, so a page that reads it renders. */
const SLOT_PROPS = { field: {}, errors: [] };

const printing = vue.defineComponent({
  inheritAttrs: false,
  setup:
    (_props, { attrs, slots }) =>
    () =>
      vue.h("div", [
        JSON.stringify(attrs),
        ...SHOWN_SLOTS.map((name) => slots[name]?.(SLOT_PROPS) as never),
      ]),
});

const unescape = (html: string) =>
  html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^a-zA-Z/]/g, "$&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

export const i18nGlobals = {
  useI18n: () => ({ t: englishT, locale: vue.ref("en") }),
};

/** The HTML of the screen, unescaped: texts, labels and handed-over values. */
export const renderEnglish = (
  path: string,
  globals: Record<string, unknown>,
  props: Record<string, unknown> = {},
) => renderScreen("en", path, globals, props);

/** `renderEnglish` in either language, for comparing de with en. */
export async function renderScreen(
  locale: "de" | "en",
  path: string,
  globals: Record<string, unknown>,
  props: Record<string, unknown> = {},
  /* Stands in for imports that need Nuxt to run, by their specifier. */
  stubs: Record<string, unknown> = {},
): Promise<string> {
  const t = locale === "en" ? englishT : germanT;
  const { descriptor } = parse(readFileSync(path, "utf8"));
  const all = {
    ref: vue.ref,
    shallowRef: vue.shallowRef,
    computed: vue.computed,
    watch: vue.watch,
    nextTick: vue.nextTick,
    onBeforeUnmount: () => {},
    onMounted: () => {},
    resolveComponent: () => printing,
    definePageMeta: () => {},
    useHead: () => {},
    useLocalePath: () => (to: string) => to,
    useI18n: () => ({ t, locale: vue.ref(locale) }),
    ...globals,
  };
  const component = await loadSfc(path, {
    modules: await modulesOf(descriptor.scriptSetup?.content ?? "", stubs),
    globals: all,
    render: true,
  });
  const app = vue.createSSRApp({
    render: () =>
      vue.h(vue.Suspense, null, {
        default: () => vue.h(component as never, props),
      }),
  });
  app.config.globalProperties.$t = t as never;
  /* `<i18n-t>`: the message with each named part filled from its slot. */
  app.component(
    "i18n-t",
    vue.defineComponent({
      props: { keypath: { type: String, required: true } },
      setup:
        (translated, { slots }) =>
        () =>
          /* Each placeholder is kept, so its slot can take its place. */
          t(
            translated.keypath,
            Object.fromEntries(
              Object.keys(slots).map((name) => [name, `{${name}}`]),
            ),
          )
            .split(/(\{\w+\})/)
            .map((part) => {
              const name = /^\{(\w+)\}$/.exec(part)?.[1];
              return name ? (slots[name]?.() as never) : part;
            }),
    }),
  );
  const tags = descriptor.template!.content.matchAll(/<([A-Z][A-Za-z0-9]*)/g);
  for (const tag of new Set([...tags].map((found) => found[1]!))) {
    app.component(tag, printing);
  }
  return unescape(await renderToString(app));
}

/* Words and letters only German text has. */
const GERMAN =
  /[äöüÄÖÜß„]|\b(Klicks|Seiten?|Gruppen?|Zeitraum|Suchanfragen?|Impressionen|Zeilen|Ebenen?|Monate|Tage|Verbindung|Unbekannt|Fehlgeschlagen|Aktuell|Verlauf|Ereignis|Abdeckung|Kontingent|Marke|Regeln|Abbrechen|Keine?|keine?|nicht|noch|und|oder|vom|von|bis|mit|aus|werden|wird)\b/;

/* The date filter is handed options with German labels and names them by
   their value, so those labels are never shown. */
const PERIOD_OPTIONS = /"options":\[\{"value":"1m".*?\]/g;

/** The German words left in the output, each with what surrounds it. */
export function germanLeftovers(output: string) {
  const shown = output.replace(PERIOD_OPTIONS, "");
  return [...shown.matchAll(new RegExp(GERMAN, "g"))].map((found) =>
    shown.slice(Math.max(0, found.index - 40), found.index + 40),
  );
}
