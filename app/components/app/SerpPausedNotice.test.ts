/* The notice above the keywords while a cost limit stops the measurements. */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as vue from "vue";

import { germanT } from "../../test/locale-t";
import { loadSfc } from "../../test/load-sfc";
import { findAll, mount, textOf } from "../../test/mount";
import { uiKit } from "../../test/ui-kit";
import * as money from "~~/shared/utils/money";
import type { ProjectSpend } from "../../../shared/types/spend";

const REACHED: ProjectSpend = {
  state: "reached",
  scope: "project_month",
  month: "2026-12",
  limitEndsOn: "2027-01-01",
  monthSpentUsd: 15,
  monthLimitUsd: 15,
  monthFreeUsd: 0,
  freeLimit: "project",
  limitSource: "own",
  adhocCeilingPercent: 90,
  features: [],
  accountFreeUsedUp: null,
  accountTooSmall: false,
  skips: [
    {
      feature: "rank_tracking",
      scope: "project_month",
      units: 12,
      since: "2026-12-10",
    },
  ],
};

async function open(spend: ProjectSpend | null) {
  const component = await loadSfc("app/components/app/SerpPausedNotice.vue", {
    modules: { "~~/shared/utils/money": money },
    globals: {
      useI18n: () => ({ t: germanT, locale: vue.ref("de") }),
      useLocalePath: () => (path: string) => path,
      useProjectSpend: () => ({ data: vue.ref(spend) }),
    },
    render: true,
  });
  const root = mount(component, () => ({ projectId: "p" }), uiKit);
  return { root, text: textOf(root) };
}

afterEach(() => vi.unstubAllGlobals());

describe("SerpPausedNotice", () => {
  it("stays away while nothing is reached", async () => {
    expect((await open(null)).text).toBe("");
    expect((await open({ ...REACHED, state: "warning" })).text).toBe("");
  });

  it("says since when, why, until when, and links to the costs", async () => {
    const { root, text } = await open(REACHED);

    expect(text).toContain("10.12.");
    expect(text).toContain(germanT("cost.paused.project"));
    expect(text).toContain("01.01.2027");
    expect(findAll(root, (node) => node.tag === "a")[0]!.props.href).toBe(
      "/project/p/settings/costs",
    );
  });

  it("names the daily limit of the instance", async () => {
    const { text } = await open({
      ...REACHED,
      scope: "instance_day",
      accountFreeUsedUp: null,
      skips: [],
    });

    expect(text).toContain(germanT("cost.paused.now"));
    expect(text).toContain(germanT("cost.paused.day"));
  });

  it("names the account's monthly budget, with and without a date", async () => {
    const account = { ...REACHED, scope: "account_month" as const, skips: [] };
    const dated = await open(account);
    const undated = await open({ ...account, limitEndsOn: null });

    expect(dated.text).toContain(germanT("cost.paused.account"));
    expect(dated.text).toContain("01.01.2027");
    expect(undated.text).toContain(germanT("cost.paused.account"));
  });

  /* RANKH-133: a reached cap that waiting does not end is stopped by its size.
     Pausing keywords frees nothing there, so the notice does not advise it. */
  it("does not advise to pause keywords for a reached cap that never ends by waiting", async () => {
    const { text } = await open({
      ...REACHED,
      scope: "account_month",
      limitEndsOn: null,
      accountTooSmall: false,
      skips: [],
    });

    expect(text).toContain(germanT("cost.paused.account"));
    expect(text).not.toContain(germanT("cost.limit.accountHelp"));
    expect(text).not.toMatch(/Pausiere/);
  });

  it("calls a cap that nothing fits under too small, not used up", async () => {
    const { text } = await open({
      ...REACHED,
      scope: "account_month",
      limitEndsOn: null,
      accountTooSmall: true,
      skips: [],
    });

    expect(text).toContain("Das Ausgabenlimit reicht nicht.");
    expect(text).not.toContain(germanT("cost.paused.account"));
    expect(text).not.toContain(germanT("cost.limit.accountHelp"));
  });
});
