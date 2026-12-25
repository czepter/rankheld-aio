/* The account page's line for the monthly spend cap: amounts, hidden amounts and
   the used up state. */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as vue from "vue";

import { useMoney } from "../../composables/useMoney";
import { germanT } from "../../test/locale-t";
import { loadSfc, vue as sfcVue } from "../../test/load-sfc";
import { findAll, mount, textOf } from "../../test/mount";
import * as accountLimit from "../../utils/account-limit";
import * as money from "~~/shared/utils/money";
import type { AccountSpendState } from "../../../shared/utils/account-tracking";

const STATE: AccountSpendState = {
  limitUsd: 20,
  spentUsd: 5,
  plannedUsd: 10,
  freeUsd: 5,
  reason: null,
};

const HIDDEN: AccountSpendState = {
  ...STATE,
  plannedUsd: null,
  freeUsd: null,
};

async function open(spend: AccountSpendState | null) {
  const i18n = () => ({ t: germanT, locale: vue.ref("de") });
  vi.stubGlobal("useI18n", i18n);
  const component = await loadSfc("app/components/app/AccountSpendLine.vue", {
    modules: {
      "~~/shared/utils/money": money,
      "~/utils/account-limit": accountLimit,
    },
    globals: { useI18n: i18n, useMoney, computed: sfcVue.computed },
    render: true,
  });
  const root = mount(component, () => ({ spend }));
  return { root, text: textOf(root).replace(/\s/g, " ") };
}

afterEach(() => vi.unstubAllGlobals());

describe("AccountSpendLine", () => {
  it("renders nothing without a cap", async () => {
    expect((await open(null)).text).toBe("");
  });

  it("lists used, limit, planned and free", async () => {
    const { text, root } = await open(STATE);

    expect(text).toContain(
      "5,00 $ von 20,00 $ in diesem Monat verwendet, 10,00 $ für geplante Rankings vorgemerkt, 5,00 $ frei",
    );
    const line = findAll(root, (node) => node.tag === "p")[0]!;
    expect(line.props["aria-live"]).toBe("polite");
  });

  it("adds from when new orders run once used up", async () => {
    const { text } = await open({
      ...STATE,
      freeUsd: 0,
      reason: { kind: "planned", resumesOn: "2027-01-01" },
    });

    expect(text).toContain("Neue Aufträge gehen wieder ab 01.01.2027.");
  });

  it("shows the cap and the spend for hidden amounts", async () => {
    const { text } = await open(HIDDEN);

    expect(text).toContain("5,00 $ von 20,00 $ in diesem Monat verwendet");
    expect(text).not.toContain("vorgemerkt");
    expect(text).not.toContain("frei");
  });

  it("adds the used up state for hidden amounts", async () => {
    const { text } = await open({
      ...HIDDEN,
      reason: { kind: "planned", resumesOn: null },
    });

    expect(text).toContain("5,00 $ von 20,00 $ in diesem Monat verwendet.");
    expect(text).toContain("Das Monatsbudget des Kontos ist verplant.");
    expect(text).toContain("Pausiere Keywords");
    expect(text).not.toContain("vorgemerkt");
  });

  it("names a cap of 0 $ with nothing used as too low, not planned", async () => {
    const { text, root } = await open({
      ...HIDDEN,
      limitUsd: 0,
      spentUsd: 0,
      reason: { kind: "tooSmall", resumesOn: null },
    });

    expect(text).toContain("0,00 $ von 0,00 $ in diesem Monat verwendet.");
    expect(text).toContain("Das Ausgabenlimit reicht nicht.");
    expect(text).not.toMatch(/verplant|Pausiere|verbraucht/);
    const line = findAll(root, (node) => node.tag === "p")[0]!;
    expect(line.props.class).toContain("text-red");
  });

  it("names a cap of 0 $ with something used as used up, never to pause", async () => {
    const { text } = await open({
      ...STATE,
      limitUsd: 0,
      spentUsd: 0.5,
      plannedUsd: 0,
      freeUsd: 0,
      reason: { kind: "usedUp", resumesOn: null },
    });

    expect(text).toContain("0,50 $ von 0,00 $ in diesem Monat verwendet");
    expect(text).toContain("Das Monatsbudget des Kontos ist verbraucht.");
    expect(text).not.toMatch(/verplant|Pausiere|reicht nicht/);
  });

  it("keeps the advice to pause where the planned rankings fill the cap", async () => {
    const { text } = await open({
      ...STATE,
      limitUsd: 5,
      spentUsd: 1,
      plannedUsd: 4,
      freeUsd: 0,
      reason: { kind: "planned", resumesOn: null },
    });

    expect(text).toContain("Das Monatsbudget des Kontos ist verplant.");
    expect(text).toContain("Pausiere Keywords");
    expect(text).not.toContain("reicht nicht");
  });
});
