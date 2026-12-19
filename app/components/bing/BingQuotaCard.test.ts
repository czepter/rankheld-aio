/* The quota card: the number left, the limit when Bing gave one, the failure. */
import { beforeAll, describe, expect, it } from "vitest";

import { germanT } from "../../test/locale-t";
import { loadSfc, vue } from "../../test/load-sfc";
import { findAll, mount, textOf } from "../../test/mount";
import { uiKit } from "../../test/ui-kit";
import type { BingQuotaAnswer } from "../../utils/bing-section";

const quota = (patch: Partial<BingQuotaAnswer> = {}): BingQuotaAnswer => ({
  remaining: 9870,
  limit: 10000,
  monthlyRemaining: null,
  submittedToday: 130,
  resetsAt: "2026-12-20T00:00:00.000Z",
  canSubmit: true,
  ...patch,
});

let Card: unknown;

beforeAll(async () => {
  Card = await loadSfc("app/components/bing/BingQuotaCard.vue", {
    render: true,
    globals: {
      computed: vue.computed,
      useI18n: () => ({ t: germanT, locale: vue.ref("de") }),
    },
    modules: {
      "~/utils/bing-section": await import("../../utils/bing-section"),
    },
  });
}, 30_000);

const render = (props: {
  quota: BingQuotaAnswer | null;
  state: "loading" | "failed" | "ready";
}) =>
  mount(
    Card,
    () => props,
    (app) => {
      uiKit(app);
      app.component(
        "RhMeter",
        vue.defineComponent({
          props: { pct: Number },
          setup: (props) => () => vue.h("i", { "data-pct": String(props.pct) }),
        }),
      );
    },
  );

describe("BingQuotaCard", () => {
  it("shows what is left of the daily limit, with a bar", () => {
    const root = render({ quota: quota(), state: "ready" });

    expect(textOf(root)).toContain("Heute noch verfügbar");
    expect(textOf(root)).toContain("9.870 von 10.000");
    const bar = findAll(root, (node) => node.tag === "i")[0]!;
    expect(Number(bar.props["data-pct"])).toBeCloseTo(98.7, 1);
  });

  it("shows no limit and no bar when Bing gave none", () => {
    const root = render({
      quota: quota({ limit: null, remaining: 40 }),
      state: "ready",
    });

    expect(textOf(root)).toContain("40");
    expect(textOf(root)).not.toContain("von");
    expect(findAll(root, (node) => node.tag === "i")).toHaveLength(0);
  });

  it("says when the account may not submit", () => {
    const root = render({
      quota: quota({ canSubmit: false }),
      state: "ready",
    });

    expect(textOf(root)).toContain("Das Bing-Konto hat keine Schreibrechte.");
  });

  it("shows loading and failure instead of a number", () => {
    expect(textOf(render({ quota: null, state: "loading" }))).toContain("Lädt");
    const failed = textOf(render({ quota: null, state: "failed" }));
    expect(failed).toContain("Das Kontingent ließ sich nicht abrufen.");
    expect(failed).not.toContain("—");
  });
});
