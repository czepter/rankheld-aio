/* Who sees AI visibility and which AI searches it asks: loaded, saved, a
   failed save and load, and the last switched-on AI search stays on. */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as vue from "vue";

import { germanT } from "../../test/locale-t";
import { loadSfc, vue as sfcVue } from "../../test/load-sfc";
import { click, findAll, mount, settle, textOf } from "../../test/mount";
import { uiKit } from "../../test/ui-kit";
import * as aiVisibility from "../../utils/ai-visibility";

const ALL = ["chatgpt", "gemini", "google_ai_mode"];

const values = (changes: Record<string, unknown> = {}) => ({
  "aiVisibility.access": "off",
  "aiVisibility.engines": ALL,
  ...changes,
});

const box = (tag: string) =>
  sfcVue.defineComponent({
    setup:
      (_props, { slots }) =>
      () =>
        sfcVue.h(tag, slots.default?.()),
  });

async function open({
  stored = { values: values(), invalid: [] as string[] },
  loadError = null as Error | null,
  saveFails = false,
} = {}) {
  const i18n = () => ({ t: germanT, locale: vue.ref("de") });
  vi.stubGlobal("useI18n", i18n);
  const toast = { success: vi.fn(), error: vi.fn() };
  const refreshNuxtData = vi.fn(async () => {});
  const fetch = vi.fn(
    async (_url: string, options: { body: Record<string, unknown> }) => {
      if (saveFails) throw new Error("down");
      return {
        values: { ...stored.values, ...options.body },
        invalid: [],
      };
    },
  );
  const component = await loadSfc(
    "app/components/admin/AdminAiVisibilitySettings.vue",
    {
      modules: {
        "~/utils/ai-visibility": aiVisibility,
        "~/composables/useProjectData": { PROJECTS_DATA_KEY: "projects-key" },
      },
      globals: {
        $fetch: fetch,
        useI18n: i18n,
        useId: () => "aiv",
        useNuxtApp: () => ({ $toast: toast }),
        refreshNuxtData,
        useAsyncData: async () => ({
          data: sfcVue.ref(loadError ? null : stored),
          error: sfcVue.ref(loadError),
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
    (app) => {
      uiKit(app);
      for (const name of [
        "Select",
        "SelectTrigger",
        "SelectValue",
        "SelectContent",
        "SelectItem",
      ]) {
        app.component(name, box("div"));
      }
    },
  );
  await settle();
  const engine = (name: string) =>
    findAll(root, (node) => node.props["data-engine"] === name)[0]!;
  const access = () =>
    findAll(root, (node) => "onUpdate:modelValue" in node.props).find(
      (node) => typeof node.props["model-value"] === "string",
    )!;
  return {
    fetch,
    toast,
    refreshNuxtData,
    root,
    engine,
    text: () => textOf(root).replace(/\s+/g, " "),
    flip: async (name: string, on: boolean) => {
      (engine(name).props["onUpdate:modelValue"] as (on: boolean) => void)(on);
      await settle();
    },
    choose: async (value: string) => {
      (access().props["onUpdate:modelValue"] as (value: string) => void)(value);
      await settle();
    },
    save: async () => {
      click(root, germanT("admin.aiVisibility.save"));
      await settle();
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("AdminAiVisibilitySettings", () => {
  it("shows who sees the feature and every AI search with its switch", async () => {
    const card = await open();

    expect(card.text()).toContain("Wer die Funktion sieht");
    expect(card.text()).toContain("Aus");
    expect(card.text()).toContain("Google (KI-Modus)");
    expect(card.text()).toContain(
      "Änderungen gelten ab dem nächsten Lauf. Bisherige Ergebnisse bleiben.",
    );
    for (const name of ALL) {
      expect(card.engine(name).props["model-value"]).toBe(true);
      expect(card.engine(name).props.disabled).toBe(false);
    }
    /* Each switch has its own label. */
    expect(card.engine("gemini").props.id).toBe("aiv-gemini");
    expect(
      findAll(
        card.root,
        (node) => node.tag === "label" && node.props.for === "aiv-gemini",
      ),
    ).toHaveLength(1);
  });

  it("names the admins-only rule only while it is chosen", async () => {
    const card = await open();
    expect(card.text()).not.toContain(
      "Nur in Projekten, die einem Admin gehören.",
    );

    await card.choose("admins");
    expect(card.text()).toContain("Nur in Projekten, die einem Admin gehören.");
  });

  it("saves only what changed", async () => {
    const card = await open();

    await card.save();
    expect(card.fetch).not.toHaveBeenCalled();

    await card.choose("everyone");
    await card.flip("gemini", false);
    await card.save();

    expect(card.fetch.mock.calls).toEqual([
      [
        "/api/admin/settings",
        {
          method: "PATCH",
          body: {
            "aiVisibility.access": "everyone",
            "aiVisibility.engines": ["chatgpt", "google_ai_mode"],
          },
        },
      ],
    ]);
    expect(card.toast.success).toHaveBeenCalledWith(
      "Einstellungen der KI-Sichtbarkeit gespeichert",
    );
    /* RANKH-130: the sidebar entry follows without a reload. */
    expect(card.refreshNuxtData).toHaveBeenCalledWith("projects-key");
  });

  it("asks for the project list again only when who sees it changed", async () => {
    const card = await open();

    await card.flip("gemini", false);
    await card.save();
    expect(card.fetch).toHaveBeenCalledTimes(1);
    expect(card.refreshNuxtData).not.toHaveBeenCalled();
  });

  it("keeps the last switched-on AI search on and says why", async () => {
    const card = await open({
      stored: {
        values: values({ "aiVisibility.engines": ["gemini"] }),
        invalid: [],
      },
    });

    expect(card.engine("gemini").props.disabled).toBe(true);
    expect(card.engine("gemini").props["aria-describedby"]).toBe(
      "aiv-last-engine",
    );
    expect(card.engine("chatgpt").props.disabled).toBe(false);
    expect(card.text()).toContain(
      "Gemini lässt sich nicht abschalten, weil mindestens eine KI-Suche eingeschaltet bleiben muss.",
    );

    await card.flip("gemini", false);
    await card.save();
    expect(card.fetch).not.toHaveBeenCalled();

    /* With a second one on, both can be switched off again. */
    await card.flip("chatgpt", true);
    expect(card.engine("gemini").props.disabled).toBe(false);
    expect(card.text()).not.toContain("lässt sich nicht abschalten");
  });

  it("reports a failed save and keeps the choice", async () => {
    const card = await open({ saveFails: true });

    await card.choose("admins");
    await card.save();

    expect(card.toast.error).toHaveBeenCalledWith(
      "Einstellungen der KI-Sichtbarkeit nicht gespeichert",
    );
    expect(card.refreshNuxtData).not.toHaveBeenCalled();
    expect(card.text()).toContain("Nur in Projekten, die einem Admin gehören.");
  });

  it("offers to retry a failed load", async () => {
    const card = await open({ loadError: new Error("down") });

    expect(card.text()).toContain(
      "Die Einstellungen der KI-Sichtbarkeit konnten nicht geladen werden.",
    );
    expect(card.text()).toContain("Erneut versuchen");
    expect(card.text()).not.toContain("Wer die Funktion sieht");
  });
});
