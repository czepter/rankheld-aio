/* The confirm bar together with its composable: what every state says, and
   which body the paid request gets with and without visible amounts. */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as vue from "vue";

import { useMoney } from "../../composables/useMoney";
import {
  usePaidAction,
  type CostConsent,
  type PaidActionOptions,
  type PaidEstimate,
} from "../../composables/usePaidAction";
import { useProjectSpend } from "../../composables/useProjectSpend";
import { accountLimitText } from "../../utils/account-limit";
import { localeT } from "../../test/locale-t";
import { loadSfc, vue as sfcVue } from "../../test/load-sfc";
import { click, findAll, isDisabled, mount, textOf } from "../../test/mount";
import * as money from "~~/shared/utils/money";
import type { ProjectSpend } from "../../../shared/types/spend";

const QUOTE: PaidEstimate = {
  expectedUsd: 0.03,
  maxUsd: 0.05,
  units: 2,
  assumptions: [],
};

const HIDDEN: PaidEstimate = { expectedUsd: null, maxUsd: null, units: 40 };

const SPEND: ProjectSpend = {
  state: "ok",
  scope: null,
  month: "2026-12",
  limitEndsOn: null,
  monthSpentUsd: 3,
  monthLimitUsd: 15,
  monthFreeUsd: 12,
  freeLimit: "project",
  limitSource: "own",
  adhocCeilingPercent: 90,
  features: [],
  accountFreeUsedUp: null,
  accountTooSmall: false,
  skips: [],
};

/** What `$fetch` throws. */
const refusal = (statusCode: number, data: Record<string, unknown>) =>
  Object.assign(new Error("refused"), { statusCode, data: { data } });

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/* Intl puts a no-break space before the sign; `textOf` already evens it out. */
const plain = (value: string) => value.replace(/\s/g, " ");

let language: "de" | "en" = "de";
const i18n = () => ({ t: localeT(language), locale: vue.ref(language) });

async function setup(
  options: Partial<
    PaidActionOptions<Record<string, unknown>, PaidEstimate, unknown>
  > & { spend?: ProjectSpend; afterRefusal?: ProjectSpend } = {},
  props: Record<string, unknown> = {},
) {
  const spend = vue.ref<ProjectSpend | null>(options.spend ?? SPEND);
  vi.stubGlobal("useI18n", i18n);
  vi.stubGlobal("useProjectSpend", useProjectSpend);
  vi.stubGlobal("useAsyncData", () => ({
    data: spend,
    refresh: async () => {
      if (options.afterRefusal) spend.value = options.afterRefusal;
    },
  }));

  const estimate = vi.fn(options.estimate ?? (async () => QUOTE));
  const run = vi.fn(options.run ?? (async () => "done"));
  const onDone = vi.fn();
  const paid = usePaidAction({
    projectId: "p",
    input: () => ({ seeds: ["a"] }),
    ...options,
    estimate,
    run,
    onDone,
  });

  const component = await loadSfc("app/components/app/PaidActionConfirm.vue", {
    modules: { "~~/shared/utils/money": money },
    globals: { useI18n: i18n, accountLimitText },
    render: true,
  });
  const help = await loadSfc("app/components/app/AiVisibilityLimitHelp.vue", {
    globals: {
      useAuth: () => ({ isAdmin: vue.ref(isAdmin) }),
      useLocalePath: () => (to: string) => to,
      useRoute: () => ({ params: { project: "p" } }),
      /* What the server adds for an admin only (RANKH-133 15). */
      useProjectSpend: () => ({
        data: vue.ref({
          adminLimit: { binding: "account", ownerId: "owner-1" },
        }),
      }),
    },
    render: true,
  });
  const root = mount(
    component,
    () => ({
      action: paid,
      title: "Suche bestätigen",
      verb: "suchen",
      ...props,
    }),
    (app) => {
      app.config.globalProperties.$t = localeT(language) as never;
      app.component("Icon", { render: () => null });
      app.component("AppAiVisibilityLimitHelp", help as never);
      app.component("RhButton", {
        setup:
          (_props: unknown, { slots }: { slots: { default?: () => never } }) =>
          () =>
            sfcVue.h("button", slots.default?.()),
      });
    },
  );

  const text = () => textOf(root);
  const press = async (label: string) => {
    click(root, label);
    await settle();
  };
  const open = async () => {
    void paid.open();
    await settle();
  };
  const button = (label: string) =>
    findAll(root, (node) => node.tag === "button").find(
      (node) => textOf(node) === label,
    );

  return {
    paid,
    estimate,
    run,
    onDone,
    root,
    text,
    press,
    open,
    button,
    spend,
  };
}

let isAdmin = false;

afterEach(() => {
  isAdmin = false;
  language = "de";
  vi.unstubAllGlobals();
});

describe("test setup", () => {
  it("uses one Vue for the composable and the component", () => {
    expect(vue.reactive).toBe(sfcVue.reactive);
  });
});

describe("PaidActionConfirm with visible amounts", () => {
  it("shows nothing until the button is pressed", async () => {
    const { text, estimate } = await setup();

    expect(text()).toBe("");
    expect(estimate).not.toHaveBeenCalled();
  });

  it("shows the price, then sends it as the ceiling", async () => {
    const { open, text, press, run, onDone } = await setup();

    await open();
    expect(text()).toContain("Suche bestätigen");
    expect(text()).toContain("Abbrechen");
    expect(run).not.toHaveBeenCalled();

    await press("Für höchstens 0,05 $ suchen");

    expect(run).toHaveBeenCalledWith({ seeds: ["a"] }, { maxCostUsd: 0.05 });
    expect(onDone).toHaveBeenCalledWith("done", {
      free: false,
      estimate: QUOTE,
    });
    expect(text()).toBe("");
  });

  it("leaves out „höchstens“ when there is only one price", async () => {
    const { open, button } = await setup({
      estimate: async () => ({ expectedUsd: 0.05, maxUsd: 0.05 }),
    });
    await open();

    expect(button("Für 0,05 $ suchen")).toBeDefined();
  });

  it("closes on „Abbrechen“ without buying", async () => {
    const { open, press, text, run } = await setup();

    await open();
    await press("Abbrechen");

    expect(text()).toBe("");
    expect(run).not.toHaveBeenCalled();
  });

  /* RANKH-133 3/10: a trigger behind `v-if="paid.phase === 'closed'"` is gone
     once the bar opens; the focus falls to <body>, which is no opener. */
  it("returns the keyboard to `return-focus` when the opener is gone", async () => {
    const trigger = { isConnected: false, focus: vi.fn() };
    const body = { isConnected: true, focus: vi.fn() };
    const fresh = { focus: vi.fn() };
    const document = { body, activeElement: trigger as unknown };
    vi.stubGlobal("document", document);
    const { open, press } = await setup({}, { returnFocus: () => fresh });

    await open();
    await press("Abbrechen");

    expect(fresh.focus).toHaveBeenCalledOnce();
    expect(trigger.focus).not.toHaveBeenCalled();
  });

  it("never takes <body> for the opener", async () => {
    const body = { isConnected: true, focus: vi.fn() };
    const fresh = { focus: vi.fn() };
    vi.stubGlobal("document", { body, activeElement: body });
    const { open, press } = await setup({}, { returnFocus: () => fresh });

    await open();
    await press("Abbrechen");

    expect(body.focus).not.toHaveBeenCalled();
    expect(fresh.focus).toHaveBeenCalledOnce();
  });

  it("gives the keyboard back to an opener that is still there", async () => {
    const opener = { isConnected: true, focus: vi.fn() };
    const fresh = { focus: vi.fn() };
    vi.stubGlobal("document", { body: {}, activeElement: opener });
    const { open, press } = await setup({}, { returnFocus: () => fresh });

    await open();
    await press("Abbrechen");

    expect(opener.focus).toHaveBeenCalledOnce();
    expect(fresh.focus).not.toHaveBeenCalled();
  });

  it("shows that the price is being calculated", async () => {
    const { open, text, button } = await setup({
      estimate: () => new Promise<PaidEstimate>(() => {}),
    });

    await open();

    expect(isDisabled(button("Preis wird berechnet …")!)).toBe(true);
    expect(text()).toContain("Abbrechen");
  });

  it("lays out lines, tags and the price date when stacked", async () => {
    const { open, text } = await setup(
      {
        estimate: async (): Promise<PaidEstimate> => ({
          expectedUsd: 1.4,
          maxUsd: 1.64,
          assumptions: [
            { key: "depth", params: { depth: 20 } },
            { key: "retries", params: { count: 2 } },
          ],
          pricesAsOf: "2026-11-10",
        }),
      },
      { layout: "stacked", footRows: [{ label: "Budget", value: "6,10 $" }] },
    );

    await open();

    for (const piece of [
      "Üblich 1,40 $",
      "Höchstens 1,64 $",
      "Tiefe 20",
      "bis zu 2 Wiederholungen",
      "Preise vom 10.11.2026",
      "Budget 6,10 $",
      "Für höchstens 1,64 $ suchen",
    ]) {
      expect(text()).toContain(piece);
    }
  });

  it("runs at once when the answer costs nothing", async () => {
    const { open, text, run, onDone } = await setup({
      estimate: async () => ({ expectedUsd: 0, maxUsd: 0, units: 0 }),
    });

    await open();

    expect(run).toHaveBeenCalledWith({ seeds: ["a"] }, { maxCostUsd: 0 });
    expect(onDone.mock.calls[0]![1]).toMatchObject({ free: true });
    expect(text()).toBe("");
  });

  it("blocks both buttons while the request runs", async () => {
    const { open, press, button, run } = await setup({
      run: () => new Promise(() => {}),
    });

    await open();
    await press("Für höchstens 0,05 $ suchen");

    expect(isDisabled(button("Für höchstens 0,05 $ suchen")!)).toBe(true);
    expect(isDisabled(button("Abbrechen")!)).toBe(true);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("asks again with the new price after it rose", async () => {
    let maxUsd = 0.05;
    const { open, press, text, run } = await setup({
      estimate: async () => ({ expectedUsd: 0.03, maxUsd }),
      run: async (_input: unknown, consent: CostConsent) => {
        if (consent.maxCostUsd !== 0.08) {
          maxUsd = 0.08;
          throw refusal(422, { code: "cost_above_max" });
        }
        return "done";
      },
    });

    await open();
    await press("Für höchstens 0,05 $ suchen");

    expect(text()).toContain(
      "Der Preis hat sich seit der Anzeige geändert: jetzt höchstens 0,08 $ statt 0,05 $.",
    );
    await press("Für höchstens 0,08 $ suchen");

    expect(run).toHaveBeenLastCalledWith(
      { seeds: ["a"] },
      { maxCostUsd: 0.08 },
    );
    expect(text()).toBe("");
  });

  it("offers a new try when the price cannot be calculated", async () => {
    let fails = true;
    const { open, press, text, button, run } = await setup({
      estimate: async () => {
        if (fails) throw refusal(500, {});
        return QUOTE;
      },
    });

    await open();
    expect(text()).toContain(
      "Der Preis konnte nicht berechnet werden. Ohne Preis wird nichts abgerufen.",
    );
    fails = false;
    await press("Erneut versuchen");

    expect(button("Für höchstens 0,05 $ suchen")).toBeDefined();
    expect(run).not.toHaveBeenCalled();
  });

  /* RANKH-133 10: the focused confirm button gives way to the retry. */
  it("puts the keyboard on „Erneut versuchen“ when the purchase fails", async () => {
    const body = { isConnected: true, focus: vi.fn() };
    const document = { body, activeElement: body as unknown };
    vi.stubGlobal("document", document);
    const { open, press, button } = await setup({
      run: async () => {
        throw refusal(500, { code: "provider_failed" });
      },
    });

    await open();
    await press("Für höchstens 0,05 $ suchen");

    expect(button("Erneut versuchen")!.focused).toBe(1);
  });

  it("leaves the keyboard alone after a failure when it is elsewhere", async () => {
    const elsewhere = { isConnected: true, focus: vi.fn() };
    vi.stubGlobal("document", { body: {}, activeElement: elsewhere });
    const { open, press, button } = await setup({
      run: async () => {
        throw refusal(500, { code: "provider_failed" });
      },
    });

    await open();
    await press("Für höchstens 0,05 $ suchen");

    expect(button("Erneut versuchen")!.focused).toBe(0);
  });

  it.each([
    ["provider_failed", "Der Abruf ist fehlgeschlagen."],
    [
      "provider_rate_limited",
      "Zu viele Anfragen. Versuche es in einer Minute erneut.",
    ],
  ])("says what failed for %s and keeps the way back", async (code, said) => {
    const { open, press, text, button, onDone } = await setup({
      run: async () => {
        throw refusal(502, { code });
      },
    });

    await open();
    await press("Für höchstens 0,05 $ suchen");

    expect(text()).toContain(said);
    expect(button("Erneut versuchen")).toBeDefined();
    expect(isDisabled(button("Abbrechen")!)).toBe(false);
    expect(onDone).not.toHaveBeenCalled();
  });

  it("warns near the limit and still sells", async () => {
    const { open, text, button } = await setup({
      spend: {
        ...SPEND,
        state: "warning",
        scope: "project_month",
        monthSpentUsd: 12.1,
      },
    });

    await open();

    expect(text()).toContain(
      "Du liegst bei 12,10 $ von 15,00 $. Ab 13,50 $ sind eigene Aufträge gesperrt.",
    );
    expect(button("Für höchstens 0,05 $ suchen")).toBeDefined();
  });

  it("names a reached month limit instead of a price", async () => {
    const { open, text, button, paid } = await setup({
      spend: {
        ...SPEND,
        state: "reached",
        scope: "project_month",
        limitEndsOn: "2027-01-01",
        monthSpentUsd: 15,
      },
    });

    expect(paid.blocked).not.toBeNull();
    await open();

    expect(text()).toContain(
      "Monatslimit erreicht. Dieses Projekt hat 15,00 $ von 15,00 $ ausgegeben. Neue Aufträge sind bis 01.01.2027 gesperrt.",
    );
    expect(button("Für höchstens 0,05 $ suchen")).toBeUndefined();
  });

  it("shows the reason without being opened when the form asks for it", async () => {
    const { text, button } = await setup(
      { spend: { ...SPEND, monthSpentUsd: 13.64 } },
      { blockNote: true },
    );

    expect(text()).toContain("Eigene Aufträge sind gesperrt.");
    expect(text()).toContain("zu 90 % ausgeschöpft");
    expect(button("Abbrechen")).toBeUndefined();
  });

  it.each([
    ["instance_day", "Das Tageslimit der Instanz ist erreicht."],
    ["instance_month", "Das Monatslimit der Instanz ist erreicht."],
    ["project_month", "Du liegst bei 3,00 $ von 15,00 $."],
  ])("explains a 402 for %s", async (scope, said) => {
    const { open, press, text, button } = await setup({
      run: async () => {
        throw refusal(402, { code: "spend_limit_reached", scope });
      },
    });

    await open();
    await press("Für höchstens 0,05 $ suchen");

    expect(text()).toContain(said);
    expect(button("Für höchstens 0,05 $ suchen")).toBeUndefined();
  });

  it("closes when what was priced changes", async () => {
    const seeds = vue.ref("a");
    const { open, text } = await setup({
      input: () => ({ seeds: seeds.value }),
    });

    await open();
    seeds.value = "b";
    await settle();

    expect(text()).toBe("");
  });

  it("disables the confirm button while the request is held back", async () => {
    const { open, text, button } = await setup({
      estimate: async () => ({ ...QUOTE, blocked: true }),
    });

    await open();

    expect(text()).toContain("Zeitüberschreitung");
    expect(isDisabled(button("Für höchstens 0,05 $ suchen")!)).toBe(true);
  });
});

describe("PaidActionConfirm with hidden amounts", () => {
  const spend = { ...SPEND, monthSpentUsd: null, monthLimitUsd: null };

  it("shows units, sends `confirmed: true` and no amount", async () => {
    const { open, text, press, run } = await setup({
      spend,
      estimate: async () => HIDDEN,
    });

    await open();
    expect(text()).toContain("40 Einheiten");
    expect(text()).not.toContain("$");
    await press("Suchen");

    expect(run.mock.calls).toEqual([[{ seeds: ["a"] }, { confirmed: true }]]);
  });

  it("states a reached limit without amounts", async () => {
    const { open, text } = await setup({
      spend: {
        ...spend,
        state: "reached",
        scope: "project_month",
        limitEndsOn: "2027-01-01",
      },
      estimate: async () => HIDDEN,
    });

    await open();

    expect(text()).toContain(
      "Monatslimit erreicht. Neue Aufträge sind bis 01.01.2027 gesperrt.",
    );
    expect(text()).not.toContain("$");
  });

  it("names a request that no longer fits without amounts", async () => {
    const { open, press, text } = await setup({
      spend,
      estimate: async () => HIDDEN,
      run: async () => {
        throw refusal(402, {
          code: "spend_limit_reached",
          scope: "project_month",
        });
      },
    });

    await open();
    await press("Suchen");

    expect(text()).toContain(
      "Dieser Auftrag passt nicht mehr ins Monatslimit dieses Projekts.",
    );
  });
});

describe("useMoney", () => {
  it("writes amounts, and units where the amount is hidden", () => {
    vi.stubGlobal("useI18n", i18n);
    const { amount, row } = useMoney();

    expect(plain(amount(1.64, 48)!)).toBe("1,64 $");
    expect(amount(null, 48)).toBe("48 Einheiten");
    expect(amount(null, 1)).toBe("1 Einheit");
    expect(amount(null, undefined)).toBeNull();
    expect(row("Danach im Monat", null, 174, { prefix: "etwa" })).toEqual({
      label: "Danach im Monat",
      value: "etwa 174",
      note: "Einheiten",
    });
    expect(
      plain(row("Danach im Monat", 6.1, 174, { prefix: "etwa" }).value),
    ).toBe("etwa 6,10 $");
  });
});

describe("PaidActionConfirm for a change of the schedule", () => {
  it("shows no limit note: the write itself buys nothing", async () => {
    const { open, button } = await setup({
      scheduleOnly: true,
      spend: { ...SPEND, state: "reached", scope: "project_month" },
    });

    await open();

    expect(button("Für höchstens 0,05 $ suchen")).toBeDefined();
  });

  it("can hold the confirm button back", async () => {
    const { open, button, press, run } = await setup(
      {},
      { confirmDisabled: true },
    );

    await open();
    await press("Für höchstens 0,05 $ suchen");

    expect(isDisabled(button("Für höchstens 0,05 $ suchen")!)).toBe(true);
    expect(run).not.toHaveBeenCalled();
  });
});

describe("PaidActionConfirm at the account cap", () => {
  const PLANNED = "Geplante Rankings laufen weiter.";
  it("blocks the start while the free part is used up", async () => {
    const { paid, open, text, button } = await setup({
      spend: {
        ...SPEND,
        accountFreeUsedUp: { resumesOn: "2027-01-01" },
      },
    });

    expect(paid.blocked).toEqual({
      kind: "accountMonth",
      reached: false,
      resumesOn: "2027-01-01",
    });
    await open();

    expect(text()).toContain(
      `Das Monatsbudget des Kontos ist verplant. ${PLANNED} Neue Aufträge gehen wieder ab 01.01.2027.`,
    );
    expect(button("Für höchstens 0,05 $ suchen")).toBeUndefined();
  });

  it("says that planned rankings stop too once the cap is reached", async () => {
    const { open, text } = await setup({
      spend: {
        ...SPEND,
        state: "reached",
        scope: "account_month",
        limitEndsOn: "2027-01-01",
      },
    });

    await open();

    expect(text()).toContain(
      "Das Monatsbudget des Kontos ist verbraucht. Weiter ab 01.01.2027.",
    );
    expect(text()).not.toContain(PLANNED);
  });
});

/* RANKH-133: a cap of 0 $ with nothing spent is not "used up". */
describe("PaidActionConfirm at an account cap that is too small", () => {
  const CAP_ZERO: ProjectSpend = {
    ...SPEND,
    state: "reached",
    scope: "account_month",
    accountTooSmall: true,
  };

  it.each([
    [
      "de",
      "Das Ausgabenlimit reicht nicht.",
      "Nur ein Rankheld-Admin kann das Ausgabenlimit ändern.",
      "Das Monatsbudget des Kontos ist verbraucht.",
    ],
    [
      "en",
      "The spend limit is too low.",
      "Only a Rankheld admin can change the spend limit.",
      "The account's monthly budget is used up.",
    ],
  ] as const)(
    "%s: reads like the limit that is too low, with whom to ask",
    async (locale, title, ask, used) => {
      language = locale;
      const { paid, open, text, button } = await setup({ spend: CAP_ZERO });

      expect(paid.blocked).toMatchObject({
        kind: "accountMonth",
        tooSmall: true,
      });
      await open();

      expect(text()).toContain(title);
      expect(text()).toContain(ask);
      expect(text()).not.toContain(used);
      expect(text()).not.toMatch(/Pausiere|Pause keywords/);
      /* The block itself is unchanged: nothing paid starts. */
      expect(button("Für höchstens 0,05 $ suchen")).toBeUndefined();
    },
  );

  it("offers an admin the way to change it", async () => {
    isAdmin = true;
    const { open, button } = await setup({ spend: CAP_ZERO });

    await open();

    expect(button("Ausgabenlimit ändern")).toBeDefined();
  });

  it("keeps the used-up text once something was spent, and says whom to ask instead of advising to pause", async () => {
    const { open, text } = await setup({
      spend: { ...CAP_ZERO, accountTooSmall: false },
    });

    await open();

    expect(text()).toContain("Das Monatsbudget des Kontos ist verbraucht.");
    expect(text()).toContain("Nur ein Rankheld-Admin kann das Ausgabenlimit");
    expect(text()).not.toMatch(/Pausiere|Weiter ab/);
    expect(text()).not.toContain("Das Ausgabenlimit reicht nicht.");
  });

  it("still blocks the trigger, whatever the wording", async () => {
    const { paid } = await setup({ spend: CAP_ZERO });
    expect(paid.blocked).not.toBeNull();
  });
});

/* RANKH-133 (11a): the grey button's own note, closed bar, says whom to ask. */
describe("PaidActionConfirm note while the bar is closed", () => {
  const ASK_DE = "Nur ein Rankheld-Admin kann das Ausgabenlimit ändern.";
  const ASK_EN = "Only a Rankheld admin can change the spend limit.";
  const asked = (root: Awaited<ReturnType<typeof setup>>["root"]) =>
    findAll(root, (node) => "data-ask-admin" in node.props).length;

  const TOO_SMALL: ProjectSpend = {
    ...SPEND,
    state: "reached",
    scope: "account_month",
    accountTooSmall: true,
  };

  it.each([
    ["de", "Das Ausgabenlimit reicht nicht.", ASK_DE],
    ["en", "The spend limit is too low.", ASK_EN],
  ] as const)(
    "%s: a limit that is too low names whom to ask without opening the bar",
    async (locale, title, ask) => {
      language = locale;
      const { text, root, paid } = await setup(
        { spend: TOO_SMALL },
        { blockNote: true },
      );

      expect(paid.phase).toBe("closed");
      expect(text()).toContain(title);
      expect(text()).toContain(ask);
      expect(asked(root)).toBe(1);
    },
  );

  it("offers an admin the way to change it on the closed note", async () => {
    isAdmin = true;
    const { root, button } = await setup(
      { spend: TOO_SMALL },
      { blockNote: true },
    );

    expect(button("Ausgabenlimit ändern")).toBeDefined();
    /* RANKH-133 (15): the account cap is changed at its owner, not on the
       provider page with the project limits. */
    expect(button("Ausgabenlimit ändern")!.props.to).toBe(
      "/admin/users/owner-1",
    );
    expect(asked(root)).toBe(0);
  });

  it("says it once: closed note and open bar never show together", async () => {
    const { open, text, root } = await setup(
      { spend: TOO_SMALL },
      { blockNote: true },
    );

    await open();

    expect(text().split(ASK_DE)).toHaveLength(2);
    expect(asked(root)).toBe(1);
  });

  it("leaves the closed note off when the page shows its own", async () => {
    const { text } = await setup({ spend: TOO_SMALL }, { blockNote: false });

    expect(text()).toBe("");
  });

  it("keeps the advice to pause where pausing frees budget: planned rankings fill the cap", async () => {
    const planned: ProjectSpend = {
      ...SPEND,
      accountFreeUsedUp: { resumesOn: null },
    };
    const closed = await setup({ spend: planned }, { blockNote: true });
    expect(closed.text()).toContain(
      "Das Monatsbudget des Kontos ist verplant.",
    );
    expect(closed.text()).toContain(
      "Pausiere Keywords oder wähle ein längeres Intervall",
    );
    expect(asked(closed.root)).toBe(0);
    vi.unstubAllGlobals();

    language = "en";
    const english = await setup({ spend: planned }, { blockNote: true });
    expect(english.text()).toContain("Pause keywords or choose a longer");
  });

  /* The table of RANKH-133: what an owner and a member of a foreign project
     read, from the same two facts the server gives them. */
  it.each([
    {
      row: "limit 0 $, nothing used",
      owner: { accountTooSmall: true, limitEndsOn: null },
      member: { accountTooSmall: true, limitEndsOn: null },
      ownerText: "Das Ausgabenlimit reicht nicht.",
      memberText: "Das Ausgabenlimit reicht nicht.",
      owner_asks: true,
      member_asks: true,
    },
    {
      row: "limit 0 $, 0.50 $ used",
      owner: { accountTooSmall: false, limitEndsOn: null },
      member: { accountTooSmall: true, limitEndsOn: null },
      ownerText: "Das Monatsbudget des Kontos ist verbraucht.",
      memberText: "Das Ausgabenlimit reicht nicht.",
      owner_asks: true,
      member_asks: true,
    },
    {
      row: "limit 1 $, 1 $ used",
      owner: { accountTooSmall: false, limitEndsOn: "2027-01-01" },
      member: { accountTooSmall: false, limitEndsOn: "2027-01-01" },
      ownerText:
        "Das Monatsbudget des Kontos ist verbraucht. Weiter ab 01.01.2027.",
      memberText:
        "Das Monatsbudget des Kontos ist verbraucht. Weiter ab 01.01.2027.",
      owner_asks: false,
      member_asks: false,
    },
  ])(
    "$row: owner and member read what the table says, closed and open",
    async ({
      owner,
      member,
      ownerText,
      memberText,
      owner_asks,
      member_asks,
    }) => {
      for (const [view, said, asks] of [
        [owner, ownerText, owner_asks],
        [member, memberText, member_asks],
      ] as const) {
        const spend: ProjectSpend = {
          ...SPEND,
          state: "reached",
          scope: "account_month",
          ...view,
        };
        for (const closedBar of [true, false]) {
          const { text, root, open } = await setup(
            { spend },
            { blockNote: closedBar },
          );
          if (!closedBar) await open();
          expect(text()).toContain(said);
          expect(text()).not.toMatch(/Pausiere/);
          expect(text()).not.toMatch(/\d,\d\d \$/);
          expect(asked(root)).toBe(asks ? 1 : 0);
          vi.unstubAllGlobals();
        }
      }
    },
  );
});

/* RANKH-131: in a narrow side card a long price left the card. Only the bar
   that asks for it gets the phone buttons; every other bar keeps its own. */
describe("PaidActionConfirm buttons", () => {
  const buttonsOf = (root: Awaited<ReturnType<typeof setup>>["root"]) => {
    const [row] = findAll(root, (node) => "data-paid-buttons" in node.props);
    const classes = (node: { props: Record<string, unknown> }) =>
      String(node.props.class).split(/\s+/);
    return {
      row: classes(row!),
      buttons: findAll(row!, (node) => node.tag === "button").map(classes),
    };
  };

  it.each(["row", "stacked"])(
    "%s: next to each other from the phone width up, as before",
    async (layout) => {
      const { open, root } = await setup({}, { layout });
      await open();

      const { row, buttons } = buttonsOf(root);
      expect(row).toEqual(
        expect.arrayContaining([
          "ml-auto",
          "justify-end",
          "max-sm:w-full",
          "max-sm:flex-col-reverse",
        ]),
      );
      expect(row).not.toContain("flex-col-reverse");
      expect(buttons).toHaveLength(2);
      for (const button of buttons) {
        expect(button).toEqual(
          expect.arrayContaining(["whitespace-nowrap", "max-sm:w-full"]),
        );
        expect(button).not.toContain("w-full");
      }
    },
  );

  it("full-width-buttons: under each other in the full width at every width, the price may wrap", async () => {
    const { open, root, button } = await setup(
      {
        estimate: async () => ({ expectedUsd: 1234.5, maxUsd: 98765.43 }),
      },
      { layout: "stacked", fullWidthButtons: true },
    );
    await open();

    const { row, buttons } = buttonsOf(root);
    expect(row).toEqual(
      expect.arrayContaining(["flex", "w-full", "flex-col-reverse"]),
    );
    expect(row).not.toContain("ml-auto");
    expect(buttons).toHaveLength(2);
    for (const classes of buttons) {
      expect(classes).toContain("w-full");
      expect(classes).not.toContain("whitespace-nowrap");
      expect(classes.some((name) => name.startsWith("max-sm:"))).toBe(false);
    }
    expect(button("Für höchstens 98.765,43 $ suchen")).toBeDefined();
  });
});

describe("an account limit too small for the request", () => {
  const refused = (resumesOn: string | null) => ({
    run: async () => {
      throw refusal(402, {
        code: "spend_limit_reached",
        scope: "account_month",
        resumesOn,
      });
    },
  });

  it.each([
    [
      "de",
      "Das Ausgabenlimit reicht nicht.",
      "Nur ein Rankheld-Admin kann das Ausgabenlimit ändern.",
    ],
    [
      "en",
      "The spend limit is too low.",
      "Only a Rankheld admin can change the spend limit.",
    ],
  ] as const)(
    "%s: says so without naming the account, and whom to ask",
    async (locale, title, ask) => {
      language = locale;
      const { open, press, text, root } = await setup(refused(null));

      await open();
      const buy = findAll(
        root,
        (node) => "data-paid-confirm-button" in node.props,
      )[0]!;
      await press(textOf(buy));

      expect(text()).toContain(title);
      expect(text()).toContain(ask);
      expect(text()).not.toMatch(/Konto|account/i);
    },
  );

  it("offers an admin the way to change it", async () => {
    isAdmin = true;
    const { open, press, button } = await setup(refused(null));

    await open();
    await press("Für höchstens 0,05 $ suchen");

    expect(button("Ausgabenlimit ändern")).toBeDefined();
  });

  it("keeps the monthly budget text when a new month helps", async () => {
    const { open, press, text } = await setup(refused("2027-01-01"));

    await open();
    await press("Für höchstens 0,05 $ suchen");

    expect(text()).toContain("Das Monatsbudget des Kontos ist verplant.");
    expect(text()).toContain("01.01.2027");
    expect(text()).not.toContain("Das Ausgabenlimit reicht nicht.");
  });

  it("keeps the standing account notice", async () => {
    const { open, press, text } = await setup({
      ...refused(null),
      afterRefusal: {
        ...SPEND,
        accountFreeUsedUp: { resumesOn: null },
      },
    });

    await open();
    await press("Für höchstens 0,05 $ suchen");

    expect(text()).toContain("Das Monatsbudget des Kontos ist verplant.");
    expect(text()).not.toContain("Das Ausgabenlimit reicht nicht.");
  });
});
