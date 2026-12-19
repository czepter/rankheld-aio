/* The menu with "Für KI-Agent kopieren": what it fetches first, what lands on
   the clipboard, and the toast. */
import { afterEach, describe, expect, it, vi } from "vitest";

import { loadSfc, vue } from "../../test/load-sfc";
import { germanT } from "../../test/locale-t";
import {
  comparisonOf,
  pageOf,
  scoreOf,
} from "../../test/page-comparison-fixture";
import { findAll, mount, settle, textOf } from "../../test/mount";
import * as agentText from "~~/shared/utils/page-comparison-agent-text";
import type { PageComparisonDto } from "../../../shared/types/page-comparison";

afterEach(() => vi.unstubAllGlobals());

const row = (index: number) => ({
  term: `begriff${index}`,
  counts: [1, 2, 3],
  per1000: [1, 2, 3],
  belowCutoff: [false, false, false],
  missingForOwn: false,
});

const cut = (): PageComparisonDto =>
  comparisonOf(
    [pageOf(0, { score: scoreOf({ content: 9 }) }), pageOf(1), pageOf(2)],
    {
      terms: {
        words: [row(0), row(1)],
        pairs: [],
        totalTerms: { words: 3, pairs: 0 },
      },
    },
  );

const box = (tag: string) =>
  vue.defineComponent({
    setup:
      (_props, { slots }) =>
      () =>
        vue.h(tag, slots.default?.()),
  });

async function setup(
  over: {
    cmp?: PageComparisonDto;
    loadAll?: () => Promise<unknown>;
    copy?: (text: string | Promise<string>) => Promise<void>;
    fetch?: () => Promise<unknown>;
  } = {},
) {
  vi.stubGlobal("window", { location: { href: "https://app.test/page" } });
  const toasts: { kind: string; text: string }[] = [];
  const copied: string[] = [];
  const fetched: string[] = [];
  const loadAll = vi.fn(
    over.loadAll ??
      (async () => ({
        words: [row(0), row(1), row(2)],
        pairs: [],
        totalTerms: { words: 3, pairs: 0 },
      })),
  );
  const component = await loadSfc(
    "app/components/app/PageComparisonAgentMenu.vue",
    {
      modules: {
        "~/utils/copy-to-clipboard": {
          copyTextToClipboard:
            over.copy ??
            (async (text: string | Promise<string>) => {
              copied.push(await text);
            }),
        },
        "~~/shared/utils/page-comparison-agent-text": agentText,
      },
      globals: {
        ref: vue.ref,
        useI18n: () => ({ t: germanT, locale: vue.ref("de") }),
        useNuxtApp: () => ({
          $toast: {
            success: (text: string) => toasts.push({ kind: "success", text }),
            error: (text: string) => toasts.push({ kind: "error", text }),
          },
        }),
        $fetch: async (url: string) => {
          fetched.push(url);
          return over.fetch ? over.fetch() : { measures: {} };
        },
      },
      render: true,
    },
  );
  const root = mount(
    component,
    () => ({
      projectId: "p1",
      cmp: over.cmp ?? cut(),
      positions: null,
      loadAll,
      market: "Deutschland",
    }),
    (app) => {
      app.component("Icon", { render: () => null });
      for (const name of [
        "DropdownMenu",
        "DropdownMenuTrigger",
        "DropdownMenuContent",
      ]) {
        app.component(name, box("div"));
      }
      app.component("DropdownMenuItem", {
        props: ["disabled"],
        emits: ["select"],
        setup:
          (
            props: { disabled?: boolean },
            {
              slots,
              emit,
            }: {
              slots: { default?: () => unknown };
              emit: (e: "select") => void;
            },
          ) =>
          () =>
            vue.h(
              "button",
              {
                "data-item": "1",
                disabled: props.disabled,
                onClick: () => emit("select"),
              },
              slots.default?.() as never,
            ),
      } as never);
    },
  );
  await settle();
  const item = () => findAll(root, (n) => n.props["data-item"] === "1")[0]!;
  const choose = async () => {
    (item().props.onClick as () => void)();
    await settle();
  };
  return { root, item, choose, toasts, copied, fetched, loadAll };
}

describe("PageComparisonAgentMenu", () => {
  it("is an icon button named for what it opens, with one item", async () => {
    const { root, item } = await setup();
    const trigger = findAll(
      root,
      (n) => n.props["aria-label"] !== undefined,
    )[0]!;
    expect(trigger.props["aria-label"]).toBe("Weitere Aktionen");
    expect(trigger.props.title).toBe("Weitere Aktionen");
    expect(textOf(item())).toBe("Für KI-Agent kopieren");
  });

  it("loads the whole word list, then copies the text and says so", async () => {
    const { choose, copied, toasts, loadAll, fetched } = await setup();
    await choose();
    expect(loadAll).toHaveBeenCalledTimes(1);
    expect(fetched).toEqual(["/api/projects/p1/page-comparisons/c1/measures"]);
    expect(copied).toHaveLength(1);
    expect(copied[0]).toContain("# Seitenvergleich: hochzeitsfotografie jena");
    expect(copied[0]).toContain("| begriff2 |");
    expect(copied[0]).toContain("Quelle: https://app.test/page");
    expect(copied[0]).toContain("- Markt: Deutschland");
    expect(toasts).toEqual([
      { kind: "success", text: "In die Zwischenablage kopiert" },
    ]);
  });

  it("does not load the list again when it is complete", async () => {
    const full = cut();
    full.derived.terms.totalTerms.words = 2;
    const { choose, loadAll, copied } = await setup({ cmp: full });
    await choose();
    expect(loadAll).not.toHaveBeenCalled();
    expect(copied).toHaveLength(1);
  });

  it("still copies when the measures cannot be loaded", async () => {
    const { choose, copied, toasts } = await setup({
      fetch: async () => {
        throw new Error("offline");
      },
    });
    await choose();
    expect(copied).toHaveLength(1);
    expect(toasts.map((t) => t.kind)).toEqual(["success"]);
  });

  it("reports a failed copy", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { choose, toasts } = await setup({
      copy: async () => {
        throw new Error("denied");
      },
    });
    await choose();
    expect(toasts).toEqual([
      { kind: "error", text: "Kopieren fehlgeschlagen" },
    ]);
    error.mockRestore();
  });

  it("reports a word list that cannot be loaded", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { choose, toasts } = await setup({
      loadAll: async () => {
        throw new Error("offline");
      },
      copy: async (text) => {
        await text;
      },
    });
    await choose();
    expect(toasts.map((t) => t.kind)).toEqual(["error"]);
    error.mockRestore();
  });

  it("calls the clipboard inside the click, before any await", async () => {
    let calledSync = false;
    let release!: (rows: unknown) => void;
    const slow = new Promise((resolve) => (release = resolve));
    const { item, copied } = await setup({
      loadAll: () => slow,
      copy: async (text) => {
        calledSync = true;
        expect(text).toBeInstanceOf(Promise);
        copied.push(await text);
      },
    });
    (item().props.onClick as () => void)();
    /* No settle(): the call has to happen synchronously, text still pending. */
    expect(calledSync).toBe(true);
    expect(copied).toHaveLength(0);
    release({
      words: [row(0), row(1), row(2)],
      pairs: [],
      totalTerms: { words: 3, pairs: 0 },
    });
    await settle();
    expect(copied).toHaveLength(1);
  });
});
