/* AI searches switched on after the confirmation (RANKH-129): the notice names
   them, only someone who may spend gets a button, and the consent names exactly
   the AI searches of the shown amount. */
import { afterEach, describe, expect, it, vi } from "vitest";

import * as aiVisibilityComposable from "../../composables/useAiVisibility";
import { useMoney } from "../../composables/useMoney";
import { usePaidAction } from "../../composables/usePaidAction";
import { useProjectSpend } from "../../composables/useProjectSpend";
import { localeT } from "../../test/locale-t";
import { loadSfc, vue } from "../../test/load-sfc";
import { click, findAll, mount, settle, textOf } from "../../test/mount";
import { uiKit } from "../../test/ui-kit";
import { focusProbe } from "../../test/focus-probe";
import { settingsView } from "../../test/ai-visibility-screen";
import * as aiVisibility from "../../utils/ai-visibility";
import * as money from "~~/shared/utils/money";
import type { AiVisibilityCostPreviewDto } from "~~/shared/types/ai-visibility";

/**
 * `hidden`: the instance hides project amounts, the own prices still come with
 * dollars. `missing`: the answer lacks the dollars after all.
 */
type PriceMode = "shown" | "hidden" | "missing";

const preview = (
  engines: string[],
  mode: PriceMode,
  blockedBy: AiVisibilityCostPreviewDto["projectMonth"]["blockedBy"] = null,
): AiVisibilityCostPreviewDto => {
  const usd = mode === "missing" ? null : 0.0216 * engines.length;
  const month = {
    expectedUsd: usd,
    maxUsd: usd,
    units: 13 * engines.length,
    assumptions: [],
    pricesAsOf: "2026-12-24",
    amountsVisible: mode !== "missing",
  };
  return {
    activeQuestions: 1,
    engines,
    perRun: month,
    perMonth: month,
    projectMonth: {
      ...(mode === "shown"
        ? { limited: true, freeUsd: 4.2, freeLimit: "project" as const }
        : { limited: null, freeUsd: null, freeLimit: null }),
      fits: blockedBy === null,
      blockedBy,
    },
  };
};

const view = (pending = ["gemini"], active = ["chatgpt"]) => ({
  ...settingsView(),
  engines: [...active, ...pending],
  activeEngines: active,
  pendingEngines: pending,
});

type Call = { url: string; method: string; body?: unknown };

async function render({
  locale = "de",
  prices = "shown",
  canSpend = true,
  activeNow = 1,
  pending,
  active,
  changed = 0,
  blockedBy,
}: {
  locale?: "de" | "en";
  prices?: PriceMode;
  canSpend?: boolean;
  activeNow?: number;
  pending?: string[];
  active?: string[];
  /** How many confirmations meet another selection on the server. */
  changed?: number;
  blockedBy?: AiVisibilityCostPreviewDto["projectMonth"]["blockedBy"];
} = {}) {
  const calls: Call[] = [];
  const queries: unknown[] = [];
  let changesLeft = changed;
  let switchedOn = ["chatgpt", "gemini"];
  const fetch = vi.fn(
    async (
      url: string,
      options: { method?: string; body?: unknown; query?: unknown } = {},
    ) => {
      if (url.endsWith("/cost-preview")) {
        queries.push(options.query);
        return preview(switchedOn, prices, blockedBy);
      }
      if (url.endsWith("/spend")) return null;
      if (url.endsWith("/settings")) {
        return view(["gemini", "google_ai_mode"]);
      }
      calls.push({ url, method: options.method ?? "GET", body: options.body });
      if (changesLeft > 0) {
        changesLeft -= 1;
        switchedOn = ["chatgpt", "gemini", "google_ai_mode"];
        throw Object.assign(new Error("changed"), {
          statusCode: 409,
          data: { data: { code: "engines_changed" } },
        });
      }
      return view([], switchedOn);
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
        vue,
        "~/composables/useAiVisibility": aiVisibilityComposable,
        "~/composables/usePaidAction": { usePaidAction },
        "~/utils/ai-visibility": aiVisibility,
        "~~/shared/utils/money": money,
      },
      globals,
      render: true,
    });
  const notice = await load(
    "app/components/app/AiVisibilityPendingEngines.vue",
  );
  const confirm = await load("app/components/app/PaidActionConfirm.vue");
  const updates: { pendingEngines: string[] }[] = [];
  const probe = focusProbe();
  let confirmed = 0;
  const root = mount(
    notice,
    () => ({
      projectId: "p1",
      view: view(pending, active),
      activeNow,
      canSpend,
      onUpdated: (next: { pendingEngines: string[] }) => updates.push(next),
      onConfirmed: () => {
        confirmed += 1;
      },
    }),
    (app) => {
      uiKit(app);
      app.config.warnHandler = () => {};
      app.component("RhButton", probe.Button);
      app.component("AppPaidActionConfirm", confirm as never);
      app.component("AppAiVisibilityLimitHelp", { render: () => null });
      app.component("AppQuotaOwnerNote", { render: () => null });
    },
  );
  const wait = async () => {
    for (let i = 0; i < 4; i += 1) await settle();
  };
  await wait();
  const buttons = () => findAll(root, (node) => node.tag === "button");
  const confirmButton = () =>
    findAll(root, (node) => "data-paid-confirm-button" in node.props)[0];
  return {
    calls,
    queries,
    updates,
    focused: probe.focused,
    confirmed: () => confirmed,
    buttons,
    confirmButton,
    text: () => textOf(root),
    async press(label: string) {
      click(root, label);
      await wait();
    },
    async confirm() {
      (confirmButton()!.props.onClick as () => void)();
      await wait();
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

const COPY = {
  de: {
    title: "Gemini wartet auf deine Bestätigung",
    readerTitle:
      "Gemini wartet auf Bestätigung durch einen Bearbeiter oder Besitzer",
    resumeFirst: "Setze zuerst eine Frage fort.",
    cancel: "Abbrechen",
    others: "Die bestätigten KI-Suchen laufen weiter.",
    open: "KI-Suchen bestätigen",
    confirm: "Für höchstens 0,05 $ im Monat bestätigen",
    changed:
      "Die Auswahl der KI-Suchen hat sich geändert. Sieh dir den neuen Betrag an.",
    retry: "Erneut versuchen",
  },
  en: {
    title: "Gemini is waiting for your confirmation",
    readerTitle: "Gemini is waiting for confirmation by an editor or owner",
    resumeFirst: "Resume a question first.",
    cancel: "Cancel",
    others: "The confirmed AI searches keep running.",
    open: "Confirm AI searches",
    confirm: "Confirm for up to $0.05 a month",
    changed:
      "The selection of AI searches has changed. Look at the new amount.",
    retry: "Try again",
  },
} as const;

describe("AI searches waiting for the cost confirmation", () => {
  for (const locale of ["de", "en"] as const) {
    for (const prices of ["shown", "hidden"] as const) {
      it(`${locale}, project amounts ${prices}: names them and confirms the shown month`, async () => {
        const copy = COPY[locale];
        const page = await render({ locale, prices });
        expect(page.text()).toContain(copy.title);
        expect(page.text()).toContain(copy.others);
        expect(page.calls).toEqual([]);

        await page.press(copy.open);
        expect(page.queries).toEqual([
          { activeQuestions: 1, scope: "confirm" },
        ]);
        expect(textOf(page.confirmButton()!)).toBe(copy.confirm);

        await page.confirm();
        expect(page.calls).toEqual([
          {
            url: "/api/projects/p1/ai-visibility/confirm",
            method: "POST",
            body: { engines: ["chatgpt", "gemini"], maxCostUsd: 0.0432 },
          },
        ]);
        expect(page.updates.map((next) => next.pendingEngines)).toEqual([[]]);
      });
    }

    it(`${locale}: cannot be confirmed when the price comes without dollars`, async () => {
      const page = await render({ locale, prices: "missing" });
      await page.press(COPY[locale].open);

      expect(page.confirmButton()).toBeUndefined();
      expect(page.text()).toContain(
        localeT(locale)("aiVisibility.priceMissing"),
      );
      expect(page.calls).toEqual([]);
    });

    it(`${locale}: has no button without the right to spend`, async () => {
      const page = await render({ locale, canSpend: false });

      expect(page.text()).toContain(COPY[locale].readerTitle);
      expect(page.text()).not.toContain(COPY[locale].title);
      expect(page.buttons()).toEqual([]);
    });

    it(`${locale}: says to resume a question first while every one is paused`, async () => {
      const page = await render({ locale, activeNow: 0 });

      expect(page.text()).toBe(
        `${COPY[locale].title} ${COPY[locale].resumeFirst}`,
      );
      expect(page.buttons()).toEqual([]);
    });

    it(`${locale}: a reader is not asked to resume, there is nothing to do`, async () => {
      const page = await render({ locale, activeNow: 0, canSpend: false });
      expect(page.text()).toContain(COPY[locale].readerTitle);
      expect(page.text()).not.toContain(COPY[locale].resumeFirst);
    });

    it(`${locale}: goes back to the button after cancelling the bar`, async () => {
      const page = await render({ locale });
      await page.press(COPY[locale].open);
      page.focused.length = 0;
      await page.press(COPY[locale].cancel);

      expect(page.focused).toEqual([COPY[locale].open]);
      expect(page.confirmed()).toBe(0);
    });

    it(`${locale}: shows the new amount when the selection changed`, async () => {
      const copy = COPY[locale];
      const page = await render({ locale, changed: 1 });
      await page.press(copy.open);
      await page.confirm();

      expect(page.text()).toContain(copy.changed);
      expect(page.updates.map((next) => next.pendingEngines)).toEqual([
        ["gemini", "google_ai_mode"],
      ]);

      await page.press(copy.retry);
      await page.confirm();
      expect(page.calls.at(-1)!.body).toEqual({
        engines: ["chatgpt", "gemini", "google_ai_mode"],
        maxCostUsd: 0.0648,
      });
    });
  }

  it.each([
    ["de", "account_month", "Es gilt dein Kontolimit."],
    ["de", "project_month", "Es gilt das Ausgabenlimit des Projekts."],
    ["en", "account_month", "Your account limit applies."],
    ["en", "project_month", "The project’s spend limit applies."],
  ] as const)(
    "%s: names the limit that refuses, %s",
    async (locale, blockedBy, sentence) => {
      const page = await render({ locale, blockedBy });
      await page.press(COPY[locale].open);

      expect(page.text()).toContain(sentence);
    },
  );

  it("says that nothing runs while none is confirmed", async () => {
    const page = await render({ pending: ["chatgpt", "gemini"], active: [] });

    expect(page.text()).toContain(
      "ChatGPT und Gemini warten auf deine Bestätigung",
    );
    expect(page.text()).toContain(
      "Bis dahin wird nichts geprüft und nichts berechnet.",
    );
  });

  it("has nothing to confirm without an active question", async () => {
    const page = await render({ activeNow: 0 });
    expect(page.buttons()).toEqual([]);
  });
});

it("tells the page once the month is confirmed, so it can take the focus", async () => {
  const page = await render();
  await page.press(COPY.de.open);
  await page.confirm();
  expect(page.confirmed()).toBe(1);
});
