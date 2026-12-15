/* The paid backlink read of a comparison: the price on mount, the bodies, the
   bar's numbers, and what happens after. */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as vue from "vue";

import { germanT } from "../test/locale-t";
import { mount, settle } from "../test/mount";
import { usePageComparisonBacklinks } from "./usePageComparisonBacklinks";

const quote = (over: Record<string, unknown> = {}) => ({
  expectedUsd: 0.07,
  maxUsd: 0.08,
  units: 3,
  amountsVisible: true,
  cached: false,
  ...over,
});

function setup(
  answer: (url: string, options: { body?: Record<string, unknown> }) => unknown,
  onDone = vi.fn(),
) {
  const calls: { url: string; body?: Record<string, unknown> }[] = [];
  const $fetch = vi.fn(
    async (url: string, options: { body?: Record<string, unknown> } = {}) => {
      calls.push({ url, body: options.body });
      if (url.endsWith("/spend")) return null;
      const result = answer(url, options);
      if (result instanceof Error) throw result;
      return result;
    },
  );
  vi.stubGlobal("$fetch", $fetch);
  vi.stubGlobal("useI18n", () => ({ t: germanT, locale: vue.ref("de") }));
  vi.stubGlobal("useAsyncData", () => ({
    data: vue.ref(null),
    refresh: async () => {},
  }));
  let backlinks!: ReturnType<typeof usePageComparisonBacklinks>;
  mount(
    vue.defineComponent({
      setup() {
        backlinks = usePageComparisonBacklinks("proj", vue.ref("c1"), onDone);
        return () => null;
      },
    }),
    () => ({}),
  );
  const sent = () => calls.filter((call) => !call.url.endsWith("/spend"));
  return { backlinks, sent, onDone };
}

afterEach(() => vi.unstubAllGlobals());

describe("usePageComparisonBacklinks", () => {
  it("asks the free estimate with { refresh } and shows the ceiling as the price", async () => {
    const { backlinks, sent } = setup(() => quote());
    await backlinks.loadPrice(false);
    expect(sent()).toEqual([
      {
        url: "/api/projects/proj/page-comparisons/c1/backlinks/estimate",
        body: { refresh: false },
      },
    ]);
    expect(backlinks.priceText.value?.replace(/\s/g, " ")).toBe("0,08 $");
    await backlinks.loadPrice(true);
    expect(sent()[1]!.body).toEqual({ refresh: true });
  });

  it("has no price text when amounts are hidden or the estimate failed", async () => {
    const hidden = setup(() => quote({ expectedUsd: null, maxUsd: null }));
    await hidden.backlinks.loadPrice();
    expect(hidden.backlinks.priceText.value).toBeNull();
    const failed = setup(() => new Error("down"));
    await failed.backlinks.loadPrice();
    expect(failed.backlinks.priceText.value).toBeNull();
  });

  it("prices again on open, then runs with the shown ceiling in the body", async () => {
    const { backlinks, sent, onDone } = setup((url) =>
      url.endsWith("/estimate") ? quote() : { pages: [], costUsd: 0.07 },
    );
    await backlinks.open(false);
    expect(backlinks.paid.phase).toBe("ready");
    expect(sent()[0]!.body).toEqual({ refresh: false });
    await backlinks.paid.confirm();
    await settle();
    expect(sent()[1]).toEqual({
      url: "/api/projects/proj/page-comparisons/c1/backlinks",
      body: { refresh: false, maxCostUsd: 0.08 },
    });
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(backlinks.paid.phase).toBe("closed");
  });

  it("reports the pages of a paid read that came back without backlinks", async () => {
    const { backlinks, onDone } = setup((url) =>
      url.endsWith("/estimate")
        ? quote()
        : {
            pages: [
              { slot: 0, backlinks: {}, failure: null },
              { slot: 1, backlinks: null, failure: "provider_timeout" },
              { slot: 2, backlinks: null, failure: "something_else" },
            ],
            costUsd: 0.03,
          },
    );
    await backlinks.open(false);
    await backlinks.paid.confirm();
    await settle();
    expect(onDone).toHaveBeenCalled();
    expect(backlinks.failures.value).toEqual([
      { slot: 1, text: germanT("research.backlinks.error.provider_timeout") },
      { slot: 2, text: null },
    ]);
  });

  it("sends confirmed: true when amounts are hidden", async () => {
    const { backlinks, sent } = setup((url) =>
      url.endsWith("/estimate")
        ? quote({ expectedUsd: null, maxUsd: null })
        : { pages: [], costUsd: null },
    );
    await backlinks.open(false);
    await backlinks.paid.confirm();
    await settle();
    expect(sent()[1]!.body).toEqual({ refresh: false, confirmed: true });
  });

  it("asks for a fresh read on Neu laden", async () => {
    const { backlinks, sent } = setup((url) =>
      url.endsWith("/estimate") ? quote() : { pages: [], costUsd: 0.07 },
    );
    await backlinks.open(true);
    await backlinks.paid.confirm();
    await settle();
    expect(sent().map((call) => call.body?.refresh)).toEqual([true, true]);
  });

  it("runs a free cached answer without the bar", async () => {
    const { backlinks, sent, onDone } = setup((url) =>
      url.endsWith("/estimate")
        ? quote({ expectedUsd: 0, maxUsd: 0, cached: true })
        : { pages: [], costUsd: 0 },
    );
    await backlinks.open(false);
    await settle();
    expect(sent()).toHaveLength(2);
    expect(onDone).toHaveBeenCalled();
  });

  it("words a gate error with the existing backlink text", async () => {
    const gate = Object.assign(new Error("x"), {
      statusCode: 503,
      data: { data: { code: "backlinks_not_enabled" } },
    });
    const { backlinks } = setup((url) =>
      url.endsWith("/estimate") ? quote() : gate,
    );
    await backlinks.open(false);
    await backlinks.paid.confirm();
    await settle();
    expect(backlinks.paid.phase).toBe("failed");
    expect(backlinks.paid.error).toBe(
      germanT("research.backlinks.error.backlinks_not_enabled"),
    );
  });
});
