/* Setting up AI visibility costs money every week: nothing is switched on
   before the reader confirmed the shown month, the consent is that month, and
   a failure keeps every entry without creating a question twice. */
import { afterEach, describe, expect, it, vi } from "vitest";

import * as aiVisibilityComposable from "../../composables/useAiVisibility";
import { useMoney } from "../../composables/useMoney";
import { usePaidAction } from "../../composables/usePaidAction";
import { useProjectSpend } from "../../composables/useProjectSpend";
import { localeT } from "../../test/locale-t";
import { loadSfc, vue } from "../../test/load-sfc";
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
import { focusProbe } from "../../test/focus-probe";
import { settingsView } from "../../test/ai-visibility-screen";
import * as aiVisibility from "../../utils/ai-visibility";
import * as money from "~~/shared/utils/money";
import * as sharedAiVisibility from "~~/shared/utils/ai-visibility";
import type { AiVisibilityCostPreviewDto } from "~~/shared/types/ai-visibility";

const amounts = (expectedUsd: number, maxUsd: number, units: number) => ({
  expectedUsd,
  maxUsd,
  units,
  assumptions: [],
  pricesAsOf: "2026-12-24",
  amountsVisible: true,
});

/**
 * `hidden`: the instance hides project amounts, so `freeUsd` is null, but the
 * own prices of AI visibility still come with their dollars. `missing`: the
 * answer lacks the dollars after all.
 */
type PriceMode = "shown" | "hidden" | "missing";

const preview = (
  activeQuestions: number,
  fits = true,
  mode: PriceMode = "shown",
  limits: Partial<AiVisibilityCostPreviewDto["projectMonth"]> = {},
): AiVisibilityCostPreviewDto => {
  const month = amounts(
    0.0156 * activeQuestions,
    0.0216 * activeQuestions,
    13 * activeQuestions,
  );
  return {
    activeQuestions,
    engines: ["chatgpt", "gemini", "google_ai_mode"],
    perRun: amounts(0.0036 * activeQuestions, 0.0036 * activeQuestions, 3),
    perMonth:
      mode === "missing"
        ? { ...month, expectedUsd: null, maxUsd: null, amountsVisible: false }
        : month,
    projectMonth: {
      ...(mode === "shown"
        ? {
            limited: true,
            freeUsd: fits ? 4.2 : 0.01,
            freeLimit: "project",
          }
        : { limited: null, freeUsd: null, freeLimit: null }),
      fits,
      blockedBy: fits ? null : "project_month",
      ...limits,
    },
  };
};

type Call = { url: string; method: string; body?: Record<string, unknown> };

async function render({
  fits = true,
  failSwitchOn = 0,
  engines,
  prices = "shown",
  questions = [],
  failRemove = 0,
  locale = "de",
  switchOnRunsNow = true,
  limits,
  domain = "beispiel-studio.de",
}: {
  fits?: boolean;
  failSwitchOn?: number;
  engines?: string[];
  prices?: PriceMode;
  /** Questions that exist when the setup opens. */
  questions?: { cuid: string; text: string }[];
  /** How many pauses or deletes of a taken-out question fail. */
  failRemove?: number;
  locale?: "de" | "en";
  /** False: this week had its run already (RANKH-141). */
  switchOnRunsNow?: boolean;
  limits?: Partial<AiVisibilityCostPreviewDto["projectMonth"]>;
  /** The project's domain as it is stored. */
  domain?: string;
} = {}) {
  const probe = focusProbe();
  const calls: Call[] = [];
  let failuresLeft = failSwitchOn;
  let removeFailuresLeft = failRemove;
  let created = 0;
  const fetch = vi.fn(
    async (
      url: string,
      options: {
        method?: string;
        body?: Record<string, unknown>;
        query?: { activeQuestions: number };
      } = {},
    ) => {
      if (url.endsWith("/cost-preview")) {
        return preview(options.query!.activeQuestions, fits, prices, limits);
      }
      if (url.endsWith("/spend")) return null;
      calls.push({ url, method: options.method ?? "GET", body: options.body });
      const removing =
        options.method === "DELETE" ||
        (options.method === "PATCH" && options.body?.state === "paused");
      if (removing && removeFailuresLeft > 0) {
        removeFailuresLeft -= 1;
        throw Object.assign(new Error("boom"), { statusCode: 500 });
      }
      if (url.endsWith("/questions") && options.method === "POST") {
        created += 1;
        return {
          cuid: `new${created}`,
          state: "active",
          text: options.body!.text,
          createdAt: "",
          updatedAt: "",
        };
      }
      if (options.body?.enabled === true && failuresLeft > 0) {
        failuresLeft -= 1;
        throw Object.assign(new Error("boom"), { statusCode: 500 });
      }
      return settingsView({ enabled: options.body?.enabled === true });
    },
  );
  const i18n = () => ({ t: localeT(locale), locale: vue.ref(locale) });
  vi.stubGlobal("$fetch", fetch);
  vi.stubGlobal("useI18n", i18n);
  vi.stubGlobal("useMoney", useMoney);
  vi.stubGlobal("useAsyncData", () => ({
    data: vue.ref(null),
    refresh: async () => {},
  }));
  const globals = {
    ref: vue.ref,
    computed: vue.computed,
    watch: vue.watch,
    nextTick: vue.nextTick,
    $fetch: fetch,
    useI18n: i18n,
    useMoney,
    usePaidAction,
    useProjectSpend,
    useAuth: () => ({ isAdmin: vue.ref(false) }),
    useLocalePath: () => (to: string) => to,
  };
  const load = (file: string) =>
    loadSfc(file, {
      modules: {
        vue: { ...vue, vModelText },
        "~/composables/useAiVisibility": aiVisibilityComposable,
        "~/composables/usePaidAction": { usePaidAction },
        "~/utils/ai-visibility": aiVisibility,
        "~~/shared/utils/ai-visibility": sharedAiVisibility,
        "~~/shared/utils/money": money,
      },
      globals,
      render: true,
    });
  const setup = await load("app/components/app/AiVisibilitySetup.vue");
  const confirm = await load("app/components/app/PaidActionConfirm.vue");
  const help = await load("app/components/app/AiVisibilityLimitHelp.vue");
  const enabled: unknown[] = [];
  const root = mount(
    setup,
    () => ({
      projectId: "p1",
      view: {
        ...settingsView({ enabled: false, brandName: "" }, 0),
        ...(engines ? { engines } : {}),
        switchOnRunsNow,
      },
      questions: questions.map((item) => ({
        ...item,
        state: "active",
        createdAt: "",
        updatedAt: "",
      })),
      domain,
      onEnabled: (view: unknown) => enabled.push(view),
    }),
    (app) => {
      uiKit(app);
      app.config.warnHandler = () => {};
      app.component("RhButton", probe.Button);
      app.component("AppPaidActionConfirm", confirm as never);
      app.component("AppAiVisibilityLimitHelp", help as never);
      app.component("AppMarketSelect", { render: () => null });
      app.component("AppQuotaOwnerNote", { render: () => null });
    },
  );
  const wait = async () => {
    for (let i = 0; i < 4; i += 1) await settle();
  };
  await wait();
  const field = (tag: string, id?: string) =>
    findAll(
      root,
      (node) => node.tag === tag && (id === undefined || node.props.id === id),
    );
  const confirmButton = () =>
    findAll(root, (node) => "data-paid-confirm-button" in node.props)[0];
  return {
    calls,
    enabled,
    root,
    focused: probe.focused,
    watchNode: probe.watchNode,
    text: () => textOf(root),
    field,
    confirmButton,
    async type(node: (typeof root.children)[number], value: string) {
      typeInto(node, value);
      await wait();
    },
    async press(label: string) {
      click(root, label);
      await wait();
    },
    async remove(row: number) {
      const [button] = findAll(
        root,
        (node) =>
          node.tag === "button" &&
          node.props["aria-label"] === `Frage ${row} entfernen`,
      );
      (button!.props.onClick as () => void)();
      await wait();
    },
    async confirm() {
      (confirmButton()!.props.onClick as () => void)();
      await wait();
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

const QUESTION = "Welcher Fotograf in Jena macht natürliche Hochzeitsfotos?";

async function filled(options?: Parameters<typeof render>[0]) {
  const page = await render(options);
  await page.type(page.field("textarea")[0]!, QUESTION);
  await page.type(page.field("input", "aiv-brand")[0]!, "Beispiel Studio");
  await page.type(
    page.field("input", "aiv-variants")[0]!,
    "Beispielstudio, Studio Beispiel",
  );
  return page;
}

describe("AI visibility setup", () => {
  it("names only the AI searches that are switched on", async () => {
    const page = await filled({ engines: ["google_ai_mode", "chatgpt"] });
    await page.press("Prüfung einschalten");
    expect(page.text()).toContain(
      "Deine Fragen werden dafür an ChatGPT und Google (KI-Modus) übermittelt.",
    );
    expect(page.text()).toContain("ChatGPT, Google (KI-Modus)");
    expect(page.text()).not.toContain("Gemini");
  });

  it("says what is sent where in the bar that switches it on", async () => {
    const page = await render();
    expect(page.text()).toContain("Höchstens 10 aktive Fragen je Projekt.");
    expect(page.text()).not.toContain("übermittelt");

    const ready = await filled();
    await ready.press("Prüfung einschalten");
    expect(ready.text()).toContain(
      "Deine Fragen werden dafür an ChatGPT, Gemini und Google (KI-Modus) übermittelt. Gib keine personenbezogenen Daten ein.",
    );
    expect(page.text()).toContain("beispiel-studio.de zählt immer mit.");
  });

  it("asks for a question and a brand before it shows a price", async () => {
    const page = await render();
    await page.press("Prüfung einschalten");

    expect(page.text()).toContain(
      "Gib eine Frage ein oder entferne die Zeile.",
    );
    expect(page.text()).toContain("Gib deinen Markennamen ein.");
    expect(page.confirmButton()).toBeUndefined();
    expect(page.calls).toEqual([]);
  });

  it("switches on only after the shown month was confirmed, with that month", async () => {
    const page = await filled();
    await page.press("Prüfung einschalten");

    expect(page.calls).toEqual([]);
    expect(page.text()).toContain("Kosten bestätigen");
    expect(page.text()).toContain("1 Frage in 3 KI-Suchen");
    expect(page.text()).toContain("3 Antworten je Lauf");
    expect(page.text()).toContain("Erster Lauf, sofort");
    expect(page.text()).toContain("Danach jeden Montag");
    expect(page.text()).toContain("Frei im Ausgabenlimit des Projekts");
    expect(textOf(page.confirmButton()!)).toBe(
      "Für höchstens 0,03 $ im Monat einschalten",
    );

    await page.confirm();

    expect(page.calls.map(({ method, url }) => `${method} ${url}`)).toEqual([
      "PUT /api/projects/p1/ai-visibility/settings",
      "POST /api/projects/p1/ai-visibility/questions",
      "PUT /api/projects/p1/ai-visibility/settings",
    ]);
    /* Saved switched off first: nothing to consent to, nothing asked. */
    expect(page.calls[0]!.body).toEqual({
      enabled: false,
      locationCode: 2276,
      languageCode: "de",
      brandName: "Beispiel Studio",
      brandVariants: ["Beispielstudio", "Studio Beispiel"],
    });
    expect(page.calls[1]!.body).toEqual({ text: QUESTION });
    expect(page.calls[2]!.body).toMatchObject({
      enabled: true,
      maxCostUsd: 0.0216,
      /* The AI searches of the shown amount. */
      engines: ["chatgpt", "gemini", "google_ai_mode"],
    });
    expect(page.enabled).toHaveLength(1);
  });

  it("keeps every entry when switching on fails, and does not add a question twice", async () => {
    const page = await filled({ failSwitchOn: 1 });
    await page.press("Prüfung einschalten");
    await page.confirm();

    expect(page.text()).toContain(
      "Die Prüfung wurde nicht eingeschaltet. Es wurde nichts berechnet. Deine Eingaben sind noch da.",
    );
    expect(page.field("textarea")[0]!.props.value).toBe(QUESTION);
    expect(page.field("input", "aiv-brand")[0]!.props.value).toBe(
      "Beispiel Studio",
    );
    expect(page.enabled).toEqual([]);

    await page.press("Erneut versuchen");
    await page.confirm();

    const posts = page.calls.filter((call) => call.method === "POST");
    expect(posts).toHaveLength(1);
    expect(page.enabled).toHaveLength(1);
  });

  it("does not switch on when the month does not fit the limit, and says whom to ask", async () => {
    const page = await filled({ fits: false });
    await page.press("Prüfung einschalten");

    expect(page.text()).toContain("Das Ausgabenlimit reicht nicht.");
    expect(page.text()).toContain("Wende dich an ihn");
    expect(page.text()).not.toMatch(/Ausgabenlimit ändern(?!\.)/);
    expect(page.text()).toContain("Fragen ändern");
    expect(isDisabled(page.confirmButton()!)).toBe(true);
    expect(page.calls).toEqual([]);
  });

  it("shows and sends the dollars while project amounts are hidden", async () => {
    const page = await filled({ prices: "hidden" });
    await page.press("Prüfung einschalten");

    expect(page.text()).toContain("Im Monat höchstens");
    expect(page.text()).toContain("0,03 $");
    expect(page.text()).not.toContain("Frei im Ausgabenlimit");
    expect(textOf(page.confirmButton()!)).toBe(
      "Für höchstens 0,03 $ im Monat einschalten",
    );

    await page.confirm();
    expect(page.calls.at(-1)!.body).toMatchObject({
      enabled: true,
      maxCostUsd: 0.0216,
    });
    expect(page.calls.at(-1)!.body).not.toHaveProperty("confirmed");
  });

  it("says the limit is too low without its amount while project amounts are hidden", async () => {
    const page = await filled({ fits: false, prices: "hidden" });
    await page.press("Prüfung einschalten");

    expect(page.text()).toContain("Das Ausgabenlimit reicht nicht.");
    expect(page.text()).not.toContain("Frei im Ausgabenlimit");
    expect(page.text()).not.toContain("0,01 $");
    expect(page.text()).toContain("0,03 $");
    expect(isDisabled(page.confirmButton()!)).toBe(true);
    expect(page.calls).toEqual([]);
  });

  it("cannot be confirmed when the price comes without dollars", async () => {
    const page = await filled({ prices: "missing" });
    await page.press("Prüfung einschalten");

    expect(page.confirmButton()).toBeUndefined();
    expect(page.text()).toContain(
      "Der Preis konnte nicht geladen werden. Versuch es noch einmal.",
    );
    expect(page.text()).not.toContain("Kostenpflichtig einschalten");
    expect(page.calls).toEqual([]);
  });
});

/* Adding and resuming make one more question active: the bar prices that one
   question's month in dollars and sends exactly that ceiling. */
async function renderOneMore(
  kind: "resume" | "add",
  prices: PriceMode = "shown",
  locale: "de" | "en" = "de",
  limits?: Partial<AiVisibilityCostPreviewDto["projectMonth"]>,
) {
  const calls: Call[] = [];
  const fetch = vi.fn(
    async (
      url: string,
      options: {
        method?: string;
        body?: Record<string, unknown>;
        query?: { activeQuestions: number };
      } = {},
    ) => {
      if (url.endsWith("/cost-preview")) {
        return preview(
          options.query!.activeQuestions,
          !limits?.blockedBy,
          prices,
          limits,
        );
      }
      if (url.endsWith("/spend")) return null;
      calls.push({ url, method: options.method ?? "GET", body: options.body });
      return { cuid: "q2", state: "active", text: "x" };
    },
  );
  const i18n = () => ({ t: localeT(locale), locale: vue.ref(locale) });
  vi.stubGlobal("$fetch", fetch);
  vi.stubGlobal("useI18n", i18n);
  vi.stubGlobal("useMoney", useMoney);
  vi.stubGlobal("useAsyncData", () => ({
    data: vue.ref(null),
    refresh: async () => {},
  }));
  const globals = {
    ref: vue.ref,
    computed: vue.computed,
    watch: vue.watch,
    nextTick: vue.nextTick,
    $fetch: fetch,
    useI18n: i18n,
    useMoney,
    useAuth: () => ({ isAdmin: vue.ref(true) }),
    useLocalePath: () => (to: string) => to,
  };
  const load = (file: string) =>
    loadSfc(file, {
      modules: {
        vue: { ...vue, vModelText },
        "~/composables/useAiVisibility": aiVisibilityComposable,
        "~/utils/ai-visibility": aiVisibility,
        "~~/shared/utils/ai-visibility": sharedAiVisibility,
        "~~/shared/utils/money": money,
      },
      globals,
      render: true,
    });
  const component = await load(
    kind === "resume"
      ? "app/components/app/AiVisibilityResume.vue"
      : "app/components/app/AiVisibilityAddDialog.vue",
  );
  const confirm = await load("app/components/app/PaidActionConfirm.vue");
  const done: unknown[] = [];
  const root = mount(
    component,
    () =>
      kind === "resume"
        ? {
            projectId: "p1",
            question: { cuid: "q2", state: "paused", text: "Was kostet …?" },
            activeNow: 2,
            maxActive: 10,
            onResumed: (question: unknown) => done.push(question),
          }
        : {
            projectId: "p1",
            open: true,
            activeNow: 2,
            maxActive: 10,
            nextRun: "2026-12-28",
            engines: ["chatgpt", "gemini", "google_ai_mode"],
            onAdded: (question: unknown) => done.push(question),
          },
    (app) => {
      uiKit(app);
      app.config.warnHandler = () => {};
      app.component("AppPaidActionConfirm", confirm as never);
      app.component("AppAiVisibilityLimitHelp", { render: () => null });
      app.component("AppQuotaOwnerNote", { render: () => null });
      const pass = {
        setup:
          (
            _props: unknown,
            { slots }: { slots: { default?: () => unknown } },
          ) =>
          () =>
            vue.h("div", slots.default?.() as never),
      };
      for (const name of [
        "AppCapabilityGate",
        "Dialog",
        "DialogContent",
        "DialogHeader",
        "DialogTitle",
        "DialogDescription",
      ]) {
        app.component(name, pass as never);
      }
    },
  );
  const wait = async () => {
    for (let i = 0; i < 4; i += 1) await settle();
  };
  await wait();
  if (kind === "add") {
    const [field] = findAll(
      root,
      (node) => node.tag === "textarea" && node.props.id === "aiv-new",
    );
    typeInto(field!, "Welches Fotostudio in Jena macht Bewerbungsfotos?");
    await wait();
    click(root, localeT(locale)("aiVisibility.add.submit"));
  } else {
    click(root, localeT(locale)("aiVisibility.actions.resume"));
  }
  await wait();
  const button = () =>
    findAll(root, (node) => "data-paid-confirm-button" in node.props)[0];
  return {
    calls,
    done,
    text: () => textOf(root),
    button,
    async confirm() {
      (button()!.props.onClick as () => void)();
      await wait();
    },
  };
}

const OLD = [
  { cuid: "old1", text: "Was kostet ein Hochzeitsfotograf in Thüringen?" },
  { cuid: "old2", text: "Wo finde ich ein Studio für Familienfotos in Jena?" },
];
const removals = (calls: Call[]) =>
  calls
    .filter(
      (call) =>
        call.method === "DELETE" ||
        (call.method === "PATCH" && call.body?.state === "paused"),
    )
    .map((call) => `${call.method} ${call.url.split("/").pop()}`);
const switchedOn = (calls: Call[]) =>
  calls.filter((call) => call.body?.enabled === true);

describe("taking a question out of the setup", () => {
  async function withOld(options: Parameters<typeof render>[0] = {}) {
    const page = await render({ questions: OLD, ...options });
    await page.type(page.field("input", "aiv-brand")[0]!, "Beispiel Studio");
    return page;
  }

  it("pauses a question that existed before, and keeps its answers", async () => {
    const page = await withOld();
    await page.remove(1);
    await page.press("Prüfung einschalten");
    await page.confirm();

    expect(removals(page.calls)).toEqual(["PATCH old1"]);
    expect(page.calls.find((call) => call.url.endsWith("/old1"))!.body).toEqual(
      { state: "paused" },
    );
    expect(page.enabled).toHaveLength(1);
  });

  it("deletes a question that was created in this setup", async () => {
    const page = await filled({ failSwitchOn: 1 });
    await page.press("Prüfung einschalten");
    await page.confirm();
    expect(page.enabled).toEqual([]);

    await page.remove(1);
    await page.type(
      page.field("textarea")[0]!,
      "Wo finde ich ein Studio für Familienfotos in Jena?",
    );
    await page.press("Erneut versuchen");
    await page.confirm();

    expect(removals(page.calls)).toEqual(["DELETE new1"]);
    expect(page.enabled).toHaveLength(1);
  });

  it("does not switch on when pausing fails, and tries again next time", async () => {
    const page = await withOld({ failRemove: 1 });
    await page.remove(1);
    await page.press("Prüfung einschalten");
    await page.confirm();

    expect(switchedOn(page.calls)).toEqual([]);
    expect(page.enabled).toEqual([]);
    expect(page.text()).toContain(
      "Die Prüfung wurde nicht eingeschaltet. Es wurde nichts berechnet. Deine Eingaben sind noch da.",
    );
    expect(page.field("textarea")[0]!.props.value).toBe(OLD[1]!.text);

    await page.press("Erneut versuchen");
    await page.confirm();

    expect(removals(page.calls)).toEqual(["PATCH old1", "PATCH old1"]);
    expect(page.enabled).toHaveLength(1);
  });
});

describe("resuming a question", () => {
  it("shows this question and all active ones, and sends the consent", async () => {
    const page = await renderOneMore("resume");

    expect(page.text()).toContain("Kosten bestätigen");
    expect(page.text()).toContain("Nächste Prüfung");
    expect(page.text()).toContain("Diese Frage, im Monat höchstens 0,03 $");
    expect(page.text()).toContain(
      "Alle 3 aktiven Fragen, im Monat höchstens 0,07 $",
    );
    expect(page.calls).toEqual([]);
    expect(textOf(page.button()!)).toBe(
      "Für höchstens 0,03 $ im Monat fortsetzen",
    );

    await page.confirm();
    expect(page.calls).toEqual([
      {
        url: "/api/projects/p1/ai-visibility/questions/q2",
        method: "PATCH",
        body: { state: "active", maxCostUsd: 0.0216 },
      },
    ]);
    expect(page.done).toHaveLength(1);
  });
});

describe("dollars while project amounts are hidden", () => {
  for (const kind of ["resume", "add"] as const) {
    it(`${kind}: shows the dollars and sends maxCostUsd`, async () => {
      const page = await renderOneMore(kind, "hidden");
      const verb = kind === "resume" ? "fortsetzen" : "hinzufügen";

      expect(page.text()).toContain("0,03 $");
      expect(textOf(page.button()!)).toBe(
        `Für höchstens 0,03 $ im Monat ${verb}`,
      );
      await page.confirm();
      expect(page.calls).toHaveLength(1);
      expect(page.calls[0]!.body).toMatchObject({ maxCostUsd: 0.0216 });
      expect(page.calls[0]!.body).not.toHaveProperty("confirmed");
    });

    it(`${kind}: cannot be confirmed when the price comes without dollars`, async () => {
      const page = await renderOneMore(kind, "missing");

      expect(page.button()).toBeUndefined();
      expect(page.text()).toContain(
        "Der Preis konnte nicht geladen werden. Versuch es noch einmal.",
      );
      expect(page.text()).not.toContain("Kostenpflichtig");
      expect(page.calls).toEqual([]);
    });
  }
});

/* RANKH-132: the month belongs after the price, and the button starts with a
   capital. The German labels stay as they were. */
describe("the label of the paid button", () => {
  const LABELS = {
    de: {
      setup: "Für höchstens 0,03 $ im Monat einschalten",
      add: "Für höchstens 0,03 $ im Monat hinzufügen",
      resume: "Für höchstens 0,03 $ im Monat fortsetzen",
    },
    en: {
      setup: "Switch on for up to $0.03 a month",
      add: "Add for up to $0.03 a month",
      resume: "Resume for up to $0.03 a month",
    },
  } as const;

  for (const locale of ["de", "en"] as const) {
    it(`${locale}: switching on`, async () => {
      const page = await filled({ locale });
      await page.press(localeT(locale)("aiVisibility.setup.submit"));

      expect(textOf(page.confirmButton()!)).toBe(LABELS[locale].setup);
    });

    for (const kind of ["add", "resume"] as const) {
      it(`${locale}: ${kind}`, async () => {
        const page = await renderOneMore(kind, "shown", locale);

        expect(textOf(page.button()!)).toBe(LABELS[locale][kind]);
      });
    }
  }
});

/* RANKH-141: one run per project and week. Switched on again in a week that
   had its run, the first run is next Monday's, and the bar says so. */
describe("AI visibility setup: when the first run starts", () => {
  afterEach(() => vi.useRealTimers());
  const at = () =>
    vi.useFakeTimers({
      toFake: ["Date"],
      now: new Date("2026-12-24T10:00:00Z"),
    });

  it.each([
    ["de", true, "Erster Lauf, sofort", "Erster Lauf am"],
    ["de", false, "Erster Lauf am 28.12.2026", "sofort"],
    ["en", true, "First run, right away", "First run on"],
    ["en", false, "First run on 12/28/2026", "right away"],
  ] as const)(
    "%s, runs now %s: %s",
    async (locale, switchOnRunsNow, shown, absent) => {
      at();
      const page = await filled({ locale, switchOnRunsNow });
      await page.press(localeT(locale)("aiVisibility.setup.submit"));

      expect(page.text()).toContain(shown);
      expect(page.text()).not.toContain(absent);
    },
  );
});

/* RANKH-131: the side card is narrow, the price label long. */
it("puts the buttons of the setup bar under each other in the full width", async () => {
  const page = await filled({ locale: "en" });
  await page.press(localeT("en")("aiVisibility.setup.submit"));

  const [row] = findAll(page.root, (node) => "data-paid-buttons" in node.props);
  expect(String(row!.props.class).split(/\s+/)).toContain("w-full");
});

describe("which limit the month has to fit", () => {
  const COPY = {
    de: {
      project: "Frei im Ausgabenlimit des Projekts",
      account: "Frei im Kontolimit",
      blockedProject: "Es gilt das Ausgabenlimit des Projekts.",
      blockedAccount: "Es gilt dein Kontolimit.",
    },
    en: {
      project: "Left in the project’s spend limit",
      account: "Left in your account limit",
      blockedProject: "The project’s spend limit applies.",
      blockedAccount: "Your account limit applies.",
    },
  } as const;

  for (const locale of ["de", "en"] as const) {
    const copy = COPY[locale];
    const submit = localeT(locale)("aiVisibility.setup.submit");
    const open = async (options: Parameters<typeof render>[0]) => {
      const page = await render({
        locale,
        questions: [{ cuid: "old1", text: QUESTION }],
        ...options,
      });
      await page.type(page.field("input", "aiv-brand")[0]!, "Beispiel Studio");
      await page.press(submit);
      return page;
    };

    it.each(["project", "account"] as const)(
      `${locale}: labels the free room of the %s limit`,
      async (freeLimit) => {
        const page = await open({ limits: { freeLimit } });

        expect(page.text()).toContain(copy[freeLimit]);
      },
    );

    it.each([
      ["project_month", copy.blockedProject],
      ["account_month", copy.blockedAccount],
    ] as const)(
      `${locale}: names the limit that refuses, %s`,
      async (blockedBy, sentence) => {
        const page = await open({ fits: false, limits: { blockedBy } });

        expect(page.text()).toContain(
          `${localeT(locale)("aiVisibility.limit.shortTitle")} ${sentence}`,
        );
      },
    );

    it(`${locale}: names none for a reader who must not know it`, async () => {
      const page = await open({ fits: false, limits: { blockedBy: null } });

      expect(page.text()).not.toContain(copy.blockedProject);
      expect(page.text()).not.toContain(copy.blockedAccount);
    });

    it.each(["resume", "add"] as const)(
      `${locale}: names it when it refuses a %s`,
      async (kind) => {
        const page = await renderOneMore(kind, "shown", locale, {
          blockedBy: "account_month",
        });

        expect(page.text()).toContain(copy.blockedAccount);
      },
    );
  }
});

describe("RANKH-133: the setup card and the keyboard", () => {
  it.each([
    ["de", "Im Monat höchstens", "0,03 $"],
    ["en", "Per month, at most", "$0.03"],
  ] as const)(
    "%s: shows the month in the card before the bar opens",
    async (locale, label, price) => {
      const page = await render({ locale });
      const [card] = findAll(
        page.root,
        (node) => "data-card-month" in node.props,
      );

      expect(textOf(card!)).toBe(`${label} ${price}`);
      expect(page.confirmButton()).toBeUndefined();
    },
  );

  it("follows the number of questions in the card", async () => {
    const page = await render();
    await page.press("Weitere Frage");
    const [card] = findAll(
      page.root,
      (node) => "data-card-month" in node.props,
    );
    expect(textOf(card!)).toBe("Im Monat höchstens 0,05 $");
  });

  it.each([
    [
      "de",
      "https://beispiel-studio.de/",
      "beispiel-studio.de zählt immer mit.",
    ],
    ["en", "http://beispiel-studio.de", "beispiel-studio.de always counts."],
  ] as const)(
    "%s: names the domain without its protocol",
    async (locale, domain, sentence) => {
      const page = await render({ locale, domain });
      expect(page.text()).toContain(sentence);
      expect(page.text()).not.toContain("http");
    },
  );

  it("starts in the first question when it opens", async () => {
    const page = await render({ questions: OLD });
    expect(page.field("textarea").map((node) => node.focused)).toEqual([1, 0]);
  });

  it("jumps to the first question with an error, before the brand", async () => {
    const page = await render();
    page.watchNode(page.field("textarea")[0]!);
    page.watchNode(page.field("input", "aiv-brand")[0]!);
    await page.press("Prüfung einschalten");

    expect(page.focused).toEqual(["textarea"]);
  });

  it("jumps to the brand when every question is fine", async () => {
    const page = await render();
    await page.type(page.field("textarea")[0]!, QUESTION);
    page.watchNode(page.field("input", "aiv-brand")[0]!);
    await page.press("Prüfung einschalten");

    expect(page.focused).toEqual(["aiv-brand"]);
  });

  it("keeps the keyboard in the list when a question is taken out", async () => {
    const page = await render({ questions: OLD });
    const [, second] = page.field("textarea");
    page.watchNode(second!);
    await page.remove(1);

    expect(page.focused).toEqual(["textarea"]);
    expect(page.field("textarea")).toEqual([second]);
  });

  it("goes back to „Prüfung einschalten“ after „Abbrechen“ in the bar", async () => {
    const page = await filled();
    await page.press("Prüfung einschalten");
    page.focused.length = 0;
    await page.press("Abbrechen");

    expect(page.focused).toEqual(["Prüfung einschalten"]);
  });
});
