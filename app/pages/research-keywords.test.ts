/* The keyword research page: before the first search, the paid search, old
   searches that stay viewable and what is missing from a result. The form and
   the table are stubbed; the test speaks to them through their events. */
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  BASE,
  mountPage,
  settle,
  type Answer,
  SPEND,
} from "../test/research-page";
import { textOf } from "../test/mount";

const PAGE = "app/pages/project/[project]/research/keywords.vue";
const RESEARCH = `${BASE}/research/keywords`;

const SUMMARY = {
  cuid: "s1",
  seeds: ["hochzeitsfotograf jena"],
  locationCode: 9,
  languageCode: "de",
  limit: 150,
  source: "auto",
  clickstream: false,
  groupVariants: true,
  resultRows: 148,
  costUsd: 0.1,
  createdAt: "2026-12-04T15:40:00.000Z",
  lastOpenedAt: "2026-12-04T15:40:00.000Z",
  cachedUntil: null,
  viewable: true,
  incompleteSeeds: [],
};

const RESULT = {
  search: { cuid: "s1" },
  coverage: "full",
  market: {
    locationCode: 9,
    languageCode: "de",
    isLocal: false,
    nationalLocationCode: 9,
  },
  clickstream: false,
  costUsd: 0.1,
  amountsVisible: true,
  seeds: [{ seed: "hochzeitsfotograf jena", rows: [], fetchedAt: null }],
};

const line = (row: object, units: number, usd: number) => ({
  ...row,
  units,
  cached: units === 0,
  expectedUsd: usd,
  maxUsd: usd,
});
const BREAKDOWN = [
  line(
    {
      kind: "seed",
      seed: "hochzeitsfotograf jena",
      lists: ["phrase", "ideas"],
    },
    2,
    0.042,
  ),
  line(
    { kind: "seed", seed: "hochzeitsreportage", lists: ["phrase", "ideas"] },
    0,
    0,
  ),
  line({ kind: "overview", terms: 2 }, 1, 0.012),
  line({ kind: "local" }, 1, 0.004),
];
const HIDDEN = {
  expectedUsd: null,
  maxUsd: null,
  breakdown: BREAKDOWN.map((row) => ({
    ...row,
    expectedUsd: null,
    maxUsd: null,
  })),
};

const QUOTE = {
  expectedUsd: 0.1,
  maxUsd: 0.13,
  units: 4,
  breakdown: BREAKDOWN,
  assumptions: [],
  seeds: [{ seed: "hochzeitsfotograf jena", cached: false }],
  coverage: "full",
  market: RESULT.market,
};

const answers =
  ({
    searches = [],
    quote = QUOTE,
    opened,
  }: { searches?: unknown[]; quote?: object; opened?: object } = {}): Answer =>
  ({ url, method }) => {
    if (url === `${RESEARCH}/searches`) return { searches };
    if (url === `${RESEARCH}/searches/s1`) return opened;
    if (url === `${RESEARCH}/seeds`) {
      return { seeds: [{ keyword: "fotograf jena", source: "gsc" }] };
    }
    if (url === `${BASE}/serp-defaults`) {
      return { defaultSerpLocationCode: 9, defaultSerpLanguageCode: "de" };
    }
    if (url === `${RESEARCH}/estimate`) return quote;
    if (url === RESEARCH && method === "POST") return RESULT;
    return {};
  };

type Page = Awaited<ReturnType<typeof mountPage>>;

const form = (page: Page) =>
  page.all((node) => node.tag === "AppResearchForm")[0]!;

async function search(page: Page) {
  await page.fire(form(page), "onUpdate:modelValue", {
    seeds: "hochzeitsfotograf jena",
    locationCode: 9,
    languageCode: "de",
    limit: 150,
    source: "auto",
    clickstream: false,
    groupVariants: true,
  });
  await page.fire(form(page), "onSearch");
}

const bought = (page: Page) =>
  page.calls.filter((call) => call.url === RESEARCH && call.method === "POST");

const BODY = {
  seeds: ["hochzeitsfotograf jena"],
  locationCode: 9,
  languageCode: "de",
  limit: 150,
  source: "auto",
  clickstream: false,
  groupVariants: true,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("keyword research page", () => {
  it("offers suggestions before the first search", async () => {
    const page = await mountPage(PAGE, answers());

    expect(page.text()).toContain("Vorschläge");
    expect(page.text()).toContain("fotograf jena");
    expect(page.marked("data-search-entry")).toHaveLength(0);
  });

  it("lists the recent searches with what was spent on each", async () => {
    const page = await mountPage(
      PAGE,
      answers({
        searches: [SUMMARY, { ...SUMMARY, cuid: "s2", costUsd: null }],
      }),
    );

    expect(page.marked("data-search-entry")).toHaveLength(2);
    expect(page.text().match(/insgesamt 0,10 \$/g)).toHaveLength(1);
  });

  it("searches for the confirmed ceiling", async () => {
    const page = await mountPage(PAGE, answers());

    await search(page);
    expect(page.text()).toContain("Suche bestätigen");
    expect(bought(page)).toHaveLength(0);
    await page.press("Für höchstens 0,13 $ suchen");

    expect(bought(page).map((call) => call.body)).toEqual([
      { ...BODY, maxCostUsd: 0.13 },
    ]);
    expect(page.text()).toContain("Keine Ergebnisse für diesen Begriff");
  });

  it("lists what each query buys before the totals", async () => {
    const page = await mountPage(PAGE, answers());

    await search(page);
    const text = page.text().replace(/\s+/g, " ");

    expect(text).toMatch(
      /hochzeitsfotograf jena: Phrase und Ideen 2 Abfragen · 0,042 \$/,
    );
    expect(text).toMatch(
      /hochzeitsreportage: Phrase und Ideen aus dem Cache, 0 \$/,
    );
    expect(text).toMatch(/Kennzahlen der beiden Begriffe 1 Abfrage · 0,012 \$/);
    expect(text).toMatch(/Lokales Volumen für .*? 1 Abfrage · 0,004 \$/);
    expect(text).toMatch(/Erwartet 0,10 \$ Höchstens 0,13 \$/);
  });

  it("counts the lines in units without visible amounts", async () => {
    const page = await mountPage(
      PAGE,
      answers({ quote: { ...QUOTE, ...HIDDEN } }),
    );

    await search(page);
    const text = page.text().replace(/\s+/g, " ");

    expect(text).toMatch(
      /hochzeitsfotograf jena: Phrase und Ideen 2 Einheiten/,
    );
    expect(text).toMatch(/hochzeitsreportage: Phrase und Ideen aus dem Cache/);
    expect(text).toMatch(/Kennzahlen der beiden Begriffe 1 Einheit/);
    expect(text).toMatch(/Erwartet 4 Einheiten/);
    expect(text).not.toContain("$");
  });

  it("shows units and sends `confirmed` without visible amounts", async () => {
    const page = await mountPage(
      PAGE,
      answers({ quote: { ...QUOTE, ...HIDDEN } }),
    );

    await search(page);
    expect(page.text()).toContain("Einheiten");
    expect(page.text()).not.toContain("$");
    await page.press("Suchen");

    expect(bought(page).map((call) => call.body)).toEqual([
      { ...BODY, confirmed: true },
    ]);
  });

  it("opens an old search with its date and buys it again on demand", async () => {
    const page = await mountPage(
      PAGE,
      answers({
        searches: [SUMMARY],
        opened: { expired: false, result: RESULT, missing: null },
      }),
    );

    await page.press("Öffnen");
    expect(page.marked("data-older")).toHaveLength(1);
    expect(page.text()).toContain("Ergebnis vom 04.12.2026");
    expect(bought(page)).toHaveLength(0);

    await page.press("Neu abrufen");
    await page.press("Für höchstens 0,13 $ abrufen");

    expect(bought(page).map((call) => call.body)).toEqual([
      { ...BODY, maxCostUsd: 0.13 },
    ]);
  });

  it("keeps an expired search on screen with a paid refetch", async () => {
    const page = await mountPage(
      PAGE,
      answers({
        searches: [SUMMARY],
        opened: { expired: true, search: { cuid: "s1" } },
      }),
    );

    await page.press("Öffnen");

    expect(page.marked("data-expired")).toHaveLength(1);
    expect(page.text()).toContain("Ergebnis vom 04.12.2026");
    expect(page.text()).toContain("Neu abrufen");
  });

  it("buys the confirmed search again although the form changed meanwhile", async () => {
    let finish: (value: unknown) => void = () => {};
    const partial = {
      ...RESULT,
      seeds: [{ ...RESULT.seeds[0], notice: "partial" }],
    };
    let buys = 0;
    const page = await mountPage(PAGE, (call) =>
      call.url === RESEARCH && call.method === "POST" && buys++ === 0
        ? new Promise((resolve) => (finish = resolve))
        : answers()(call),
    );

    await search(page);
    await page.press("Für höchstens 0,13 $ suchen");
    await page.fire(form(page), "onUpdate:modelValue", {
      ...BODY,
      seeds: "etwas anderes",
    });
    finish(partial);
    await settle();
    await page.press("Erneut versuchen");
    await page.press("Für höchstens 0,13 $ abrufen");

    expect(bought(page).map((call) => call.body)).toEqual([
      { ...BODY, maxCostUsd: 0.13 },
      { ...BODY, maxCostUsd: 0.13 },
    ]);
  });

  it("opens the bar under the button that was clicked", async () => {
    const page = await mountPage(
      PAGE,
      answers({
        searches: [SUMMARY],
        opened: {
          expired: false,
          result: RESULT,
          missing: { seeds: [], partial: ["hochzeitsfotograf jena"] },
        },
      }),
    );
    const barInOlderCard = () =>
      textOf(page.marked("data-older")[0]!).includes(
        "Für höchstens 0,13 $ abrufen",
      );

    await page.press("Öffnen");
    await page.press("Neu abrufen");
    expect(barInOlderCard()).toBe(true);

    await page.press("Erneut versuchen");
    expect(barInOlderCard()).toBe(false);
    expect(page.text()).toContain("Für höchstens 0,13 $ abrufen");
  });

  it("says which terms came only in part", async () => {
    const page = await mountPage(
      PAGE,
      answers({
        searches: [SUMMARY],
        opened: {
          expired: false,
          result: RESULT,
          missing: { seeds: [], partial: ["hochzeitsfotograf jena"] },
        },
      }),
    );

    await page.press("Öffnen");

    expect(page.marked("data-gaps")).toHaveLength(1);
    expect(page.text()).toContain("Ein Teil der Ideen fehlt.");
  });
});

/* RANKH-133: the closed note under a blocked trigger names whom to ask, once. */
describe("keyword research while the account's cap is too low", () => {
  it("says so on the closed note and names whom to ask, once", async () => {
    const page = await mountPage(PAGE, answers(), {
      spend: {
        ...SPEND,
        state: "reached",
        scope: "account_month",
        limitEndsOn: null,
        accountTooSmall: true,
      },
    });

    expect(page.text().split("Das Ausgabenlimit reicht nicht.")).toHaveLength(
      2,
    );
    expect(page.marked("data-ask-admin")).toHaveLength(1);
    expect(page.text()).toContain(
      "Nur ein Rankheld-Admin kann das Ausgabenlimit",
    );
  });
});
