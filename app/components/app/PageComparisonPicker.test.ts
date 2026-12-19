/* The picker sheet: what is preselected, the limit of two, addresses typed in,
   the own-page select, and how a refused start is read. */
import { afterEach, describe, expect, it, vi } from "vitest";

import { loadSfc, vue } from "../../test/load-sfc";
import { germanT } from "../../test/locale-t";
import {
  findAll,
  mount,
  settle,
  textOf,
  type TestNode,
} from "../../test/mount";
import * as detailFormat from "~~/shared/utils/detail-format";
import * as errors from "../../utils/page-comparison-errors";
import * as picker from "../../utils/page-comparison-picker";
import * as url from "~~/shared/utils/page-comparison-url";
import type {
  ComparisonCandidatesDto,
  ComparisonSerpCandidate,
} from "../../../shared/types/page-comparison";

const serpRow = (
  rank: number,
  over: Partial<ComparisonSerpCandidate> = {},
): ComparisonSerpCandidate => ({
  rank,
  url: `https://rival-${rank}.de/seite/`,
  domain: `rival-${rank}.de`,
  title: `Treffer ${rank}`,
  description: null,
  tracked: null,
  directory: false,
  aggregator: false,
  own: false,
  preselected: false,
  ...over,
});

const candidates = (
  over: Partial<ComparisonCandidatesDto> = {},
): ComparisonCandidatesDto => ({
  keyword: "hochzeitsfotografie jena",
  device: "desktop",
  serpDate: "2026-12-14",
  own: {
    options: [
      {
        url: "https://eigen.de/zielseite/",
        source: "ranking",
        rank: 19,
        title: "Eigene Zielseite",
        isTarget: true,
      },
      {
        url: "https://eigen.de/preise/",
        source: "ranking",
        rank: 20,
        title: "Preise",
        isTarget: false,
      },
    ],
    defaultUrl: "https://eigen.de/zielseite/",
  },
  serp: [
    serpRow(1, { preselected: true, tracked: { label: null } }),
    serpRow(2, { preselected: true, tracked: { label: null } }),
    serpRow(3, { directory: true }),
    serpRow(4),
  ],
  maxRivals: 2,
  dailyCap: { used: 0, max: 10 },
  queueBusy: false,
  running: null,
  ...over,
});

const slot = (tag: string) =>
  vue.defineComponent({
    setup:
      (_props, { slots }) =>
      () =>
        vue.h(tag, slots.default?.()),
  });

type Fetch = (target: string, options?: Record<string, unknown>) => unknown;

async function setup(
  data: ComparisonCandidatesDto,
  options: {
    start?: Fetch;
    pages?: { id: string; url: string }[];
    initial?: { ownUrl: string; rivalUrls: string[] };
  } = {},
) {
  const calls: { target: string; options?: Record<string, unknown> }[] = [];
  const $fetch = vi.fn(
    async (target: string, opts?: Record<string, unknown>) => {
      calls.push({ target, options: opts });
      if (target.endsWith("/candidates")) return data;
      if (target.endsWith("/pages/options"))
        return { pages: options.pages ?? [] };
      return (options.start ?? (() => ({ id: "neu" })))(target, opts);
    },
  );
  const component = await loadSfc(
    "app/components/app/PageComparisonPicker.vue",
    {
      modules: {
        "~/components/ui/sheet": {
          Sheet: slot("div"),
          SheetContent: slot("div"),
          SheetTitle: slot("h2"),
        },
        "~~/shared/utils/detail-format": detailFormat,
        "~/utils/page-comparison-errors": errors,
        "~/utils/page-comparison-picker": picker,
        "~~/shared/utils/page-comparison-url": url,
      },
      globals: {
        $fetch,
        ref: vue.ref,
        computed: vue.computed,
        watch: vue.watch,
        useI18n: () => ({ t: germanT, locale: vue.ref("de") }),
        useReturnFocus: () => {},
        useRequestHeaders: () => ({}),
      },
      render: true,
    },
  );
  const emitted: Record<string, unknown[]> = {};
  const open = vue.ref(true);
  const root = mount(
    component,
    () => ({
      projectId: "p1",
      trackedId: "k1",
      open: open.value,
      "onUpdate:open": (value: boolean) => {
        open.value = value;
      },
      initial: options.initial,
      onStarted: (item: unknown) => (emitted.started ??= []).push(item),
      onRunning: (id: unknown) => (emitted.running ??= []).push(id),
    }),
    (app) => {
      app.config.globalProperties.$t = germanT as never;
      app.component("RhButton", slot("button"));
      app.component("RhChip", slot("em"));
      app.component("Icon", { render: () => null });
      app.component("AppDetailState", slot("aside"));
      app.component("Input", {
        setup: () => () => vue.h("input", {}),
      });
      app.component("Select", slot("div"));
      app.component("SelectTrigger", slot("span"));
      app.component("SelectValue", slot("span"));
      app.component("SelectContent", slot("div"));
      app.component("SelectItem", slot("div"));
    },
  );
  await settle();

  const checkboxes = () =>
    findAll(root, (n) => n.tag === "input" && n.props.type === "checkbox");
  const radios = () => findAll(root, (n) => n.props.role === "radio");
  const startButton = () =>
    findAll(root, (n) => n.tag === "button").find(
      (n) => textOf(n) === "Vergleichen",
    ) as TestNode;
  const disabled = (n: TestNode) =>
    n.props.disabled !== undefined && n.props.disabled !== false;
  const toggle = async (index: number) => {
    (checkboxes()[index]!.props.onChange as () => void)();
    await settle();
  };
  return {
    root,
    calls,
    emitted,
    open,
    checkboxes,
    radios,
    startButton,
    disabled,
    toggle,
    $fetch,
  };
}

afterEach(() => vi.restoreAllMocks());

describe("PageComparisonPicker preselection", () => {
  it("checks the suggested own page and rivals", async () => {
    const view = await setup(candidates());

    expect(view.radios().map((n) => n.props["aria-checked"])).toEqual([
      true,
      false,
    ]);
    expect(view.checkboxes().map((n) => n.props.checked)).toEqual([
      true,
      true,
      false,
      false,
    ]);
    expect(textOf(view.root)).toContain("2 von 2 gewählt");
    expect(view.disabled(view.startButton())).toBe(false);
  });

  it("names the own rows: rank, title, target chip, chips of the rivals", async () => {
    const view = await setup(candidates());
    const text = textOf(view.root);

    expect(text).toContain("Eigene Zielseite");
    expect(text).toContain("Zielseite");
    expect(text).toContain("Wettbewerber");
    expect(text).toContain("Verzeichnis");
    expect(text).toContain("eigen.de/zielseite/");
  });

  it("uses one chip for a target page that does not rank", async () => {
    const data = candidates();
    data.own.options = [
      {
        url: "https://eigen.de/zielseite/",
        source: "target",
        rank: null,
        title: null,
        isTarget: true,
      },
    ];
    const view = await setup(data);
    const text = textOf(view.root);

    expect(text).toContain("Zielseite · nicht in den Top 20");
    expect(text.match(/nicht in den Top 20/g)).toHaveLength(1);
    /* No title: the first line is the path. */
    expect(text).toContain("/zielseite/");
  });
});

describe("PageComparisonPicker rival limit", () => {
  it("disables the other rows at two and frees them again", async () => {
    const view = await setup(candidates());

    expect(view.checkboxes()[2]!.props.disabled).toBe(true);
    expect(view.checkboxes()[0]!.props.disabled).toBe(false);

    await view.toggle(0);
    expect(textOf(view.root)).toContain("1 von 2 gewählt");
    expect(view.checkboxes()[2]!.props.disabled).toBe(false);

    await view.toggle(2);
    expect(textOf(view.root)).toContain("2 von 2 gewählt");
  });

  it("does not start without a rival", async () => {
    const view = await setup(candidates());
    await view.toggle(0);
    await view.toggle(1);

    expect(textOf(view.root)).toContain("0 von 2 gewählt");
    expect(view.disabled(view.startButton())).toBe(true);
  });
});

describe("PageComparisonPicker addresses", () => {
  const openInput = async (view: Awaited<ReturnType<typeof setup>>) => {
    const link = findAll(view.root, (n) => n.tag === "button").find(
      (n) => textOf(n) === "Andere Adresse eingeben",
    );
    if (link) (link.props.onClick as () => void)();
    await settle();
    return findAll(
      view.root,
      (n) => n.tag === "input" && n.props.type === "url",
    )[0]!;
  };
  const submit = async (
    view: Awaited<ReturnType<typeof setup>>,
    value: string,
  ) => {
    const input = await openInput(view);
    (input.props["onUpdate:modelValue"] as (v: string) => void)(value);
    await settle();
    const form = findAll(view.root, (n) => n.tag === "form")[0]!;
    (form.props.onSubmit as (e: unknown) => void)({ preventDefault() {} });
    await settle();
  };

  it("adds a valid address as a removable row that counts", async () => {
    const view = await setup(candidates());
    await view.toggle(0);
    await submit(view, "https://andere.de/seite");

    expect(textOf(view.root)).toContain("andere.de/seite");
    expect(textOf(view.root)).toContain("2 von 2 gewählt");
    const remove = findAll(
      view.root,
      (n) => n.props["aria-label"] === "Entfernen",
    )[0]!;
    (remove.props.onClick as () => void)();
    await settle();
    expect(textOf(view.root)).toContain("1 von 2 gewählt");
  });

  it("refuses text that is no address", async () => {
    const view = await setup(candidates());
    await view.toggle(0);
    await submit(view, "kein link");

    expect(textOf(view.root)).toContain("Keine gültige Adresse.");
    expect(textOf(view.root)).toContain("1 von 2 gewählt");
  });

  it("refuses the own page and a chosen rival", async () => {
    const view = await setup(candidates());
    await view.toggle(0);
    await submit(view, "https://eigen.de/zielseite/");
    expect(textOf(view.root)).toContain("Diese Seite ist schon gewählt.");

    await submit(view, "https://rival-2.de/seite");
    expect(textOf(view.root)).toContain("Diese Seite ist schon gewählt.");
  });

  it("puts an earlier rival that is not in the SERP in as an address row", async () => {
    const view = await setup(candidates(), {
      initial: {
        ownUrl: "https://eigen.de/preise/",
        rivalUrls: ["https://alt.de/x/", "https://rival-3.de/seite/"],
      },
    });

    expect(textOf(view.root)).toContain("alt.de/x/");
    expect(textOf(view.root)).toContain("2 von 2 gewählt");
    expect(view.radios().map((n) => n.props["aria-checked"])).toEqual([
      false,
      true,
    ]);
  });
});

describe("PageComparisonPicker own page missing", () => {
  const missing = () => {
    const data = candidates();
    data.own.options = [
      {
        url: "https://eigen.de/zielseite/",
        source: "target",
        rank: null,
        title: null,
        isTarget: true,
      },
    ];
    return data;
  };

  it("offers a select of the project pages and starts with the choice", async () => {
    const view = await setup(missing(), {
      pages: [{ id: "a", url: "https://eigen.de/andere/" }],
    });
    const select = findAll(
      view.root,
      (n) => "onUpdate:modelValue" in n.props && n.tag === "div",
    )[0]!;
    expect(
      findAll(
        view.root,
        (n) => n.props["aria-label"] === "Andere Seite wählen",
      ),
    ).toHaveLength(1);
    expect(textOf(view.root)).toContain("/andere/");

    (select.props["onUpdate:modelValue"] as (v: string) => void)(
      "https://eigen.de/andere/",
    );
    await settle();
    (view.startButton().props.onClick as () => void)();
    await settle();

    const post = view.calls.find((call) => call.options?.method === "POST")!;
    expect(post.options?.body).toEqual({
      ownUrl: "https://eigen.de/andere/",
      rivalUrls: ["https://rival-1.de/seite/", "https://rival-2.de/seite/"],
    });
  });

  it("has no select when a page ranks", async () => {
    const view = await setup(candidates());
    expect(
      findAll(
        view.root,
        (n) => n.props["aria-label"] === "Andere Seite wählen",
      ),
    ).toHaveLength(0);
    expect(
      view.calls.some((call) => call.target.endsWith("/pages/options")),
    ).toBe(false);
  });
});

describe("PageComparisonPicker start", () => {
  const press = async (view: Awaited<ReturnType<typeof setup>>) => {
    (view.startButton().props.onClick as () => void)();
    await settle();
  };

  it("posts own and rival urls, reports the item and closes", async () => {
    const view = await setup(candidates());
    await press(view);

    const post = view.calls.find((call) => call.options?.method === "POST")!;
    expect(post.target).toBe(
      "/api/projects/p1/tracked-keywords/k1/page-comparisons",
    );
    expect(post.options?.body).toEqual({
      ownUrl: "https://eigen.de/zielseite/",
      rivalUrls: ["https://rival-1.de/seite/", "https://rival-2.de/seite/"],
    });
    expect(view.emitted.started).toEqual([{ id: "neu" }]);
    expect(view.open.value).toBe(false);
  });

  const refusal = (statusCode: number, data: Record<string, unknown>) => () => {
    throw Object.assign(new Error("refused"), { statusCode, data: { data } });
  };

  it("goes to the running analysis on 409", async () => {
    const view = await setup(candidates(), {
      start: refusal(409, { code: "comparison_running", comparisonId: "lauf" }),
    });
    await press(view);

    expect(view.emitted.running).toEqual(["lauf"]);
    expect(view.open.value).toBe(false);
  });

  it("says the daily limit is reached on 429 and stays open", async () => {
    const view = await setup(candidates(), {
      start: refusal(429, { code: "daily_cap_reached" }),
    });
    await press(view);

    expect(textOf(view.root)).toContain(
      "Das Tageslimit für Vergleiche ist erreicht.",
    );
    expect(view.open.value).toBe(true);
  });

  it("names the minutes of a busy queue", async () => {
    const view = await setup(candidates(), {
      start: refusal(503, { code: "queue_busy", retryAfterSeconds: 240 }),
    });
    await press(view);

    expect(textOf(view.root)).toContain("in 4 Minuten erneut versuchen");
  });

  it("puts a field error of the own url under the own page", async () => {
    const view = await setup(candidates(), {
      start: refusal(400, { code: "own_url_foreign_domain", field: "ownUrl" }),
    });
    await press(view);

    expect(textOf(view.root)).toContain(
      "Deine Seite muss auf deiner Domain liegen.",
    );
  });

  it("says anything else failed in one line", async () => {
    const view = await setup(candidates(), { start: refusal(500, {}) });
    await press(view);

    expect(textOf(view.root)).toContain(
      "Der Vergleich konnte nicht gestartet werden.",
    );
  });

  it("knows a reached cap when it opens and disables the button with the reason", async () => {
    const view = await setup(candidates({ dailyCap: { used: 10, max: 10 } }));

    expect(view.disabled(view.startButton())).toBe(true);
    expect(textOf(view.root)).toContain(
      "Das Tageslimit für Vergleiche ist erreicht.",
    );
  });

  it("goes to a running analysis instead of showing a dead button", async () => {
    const view = await setup(candidates({ running: { id: "lauf" } }));

    expect(view.emitted.running).toEqual(["lauf"]);
    expect(view.open.value).toBe(false);
  });
});
