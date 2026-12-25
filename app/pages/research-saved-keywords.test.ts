/* The saved keywords page: its states, the metric refresh with and without
   visible amounts, and what a selection sends. */
import { afterEach, describe, expect, it, vi } from "vitest";

import { BASE, mountPage, type Answer, SPEND } from "../test/research-page";
import type { SavedKeywordDto } from "../../shared/types/saved-keywords";

const PAGE = "app/pages/project/[project]/research/saved-keywords.vue";

const keyword = (
  id: number,
  over: Partial<SavedKeywordDto> = {},
): SavedKeywordDto => ({
  id,
  keyword: `keyword ${id}`,
  locationCode: 2276,
  languageCode: "de",
  source: "research",
  volume: 210,
  cpc: 1.84,
  competition: 0.62,
  difficulty: 38,
  intent: "commercial",
  nationalLocationCode: null,
  tags: [],
  metricsFetchedAt: "2026-12-11T10:00:00.000Z",
  isTracked: false,
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
  ...over,
});

const list = (items: SavedKeywordDto[], over: object = {}) => ({
  items,
  total: items.length,
  page: 1,
  pageSize: 50,
  count: items.length,
  untagged: items.length,
  locations: [2276],
  limit: 25_000,
  ...over,
});

const QUOTE = {
  expectedUsd: 0.08,
  maxUsd: 0.1,
  units: 3,
  assumptions: [],
  keywords: 1204,
  skippedFresh: 0,
  unsupported: 0,
  batches: 2,
};

const answers =
  (data: unknown, quote: object = QUOTE): Answer =>
  ({ url, method }) => {
    if (url === `${BASE}/saved-keywords`) return data;
    if (url === `${BASE}/keyword-tags`) return [];
    if (url === `${BASE}/serp-defaults`) {
      return { defaultSerpLocationCode: 2276, defaultSerpLanguageCode: "de" };
    }
    if (url === `${BASE}/keyword-metrics/estimate`) return quote;
    if (url === `${BASE}/keyword-metrics/refresh`) {
      return method === "GET"
        ? { run: null }
        : { started: false, run: null, skippedFresh: 0 };
    }
    return { affected: 1 };
  };

const sent = (calls: { url: string; method: string; body?: unknown }[]) =>
  calls.filter((call) => call.method === "POST");

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("saved keywords page", () => {
  it("offers research and import while nothing is saved", async () => {
    const page = await mountPage(PAGE, answers(list([])));

    expect(page.text()).toContain("Noch nichts gespeichert");
    expect(page.text()).toContain("Keywords recherchieren");
    expect(page.text()).toContain("Importieren");
  });

  it("says so when the list cannot be loaded", async () => {
    const page = await mountPage(PAGE, (call) => {
      if (call.url === `${BASE}/saved-keywords`) throw new Error("down");
      return answers(null)(call);
    });

    expect(page.text()).toContain("Die Keywords konnten nicht geladen werden.");
  });

  it("shows the rows, their market when it differs, and the limit", async () => {
    const page = await mountPage(
      PAGE,
      answers(
        list(
          [
            keyword(1, { isTracked: true }),
            keyword(2, { locationCode: 9, metricsFetchedAt: null }),
          ],
          { count: 1204, total: 1204 },
        ),
      ),
    );

    expect(page.marked("data-row")).toHaveLength(2);
    expect(page.text()).toContain("keyword 1");
    expect(page.text()).toContain("getrackt");
    expect(page.text()).toContain("Ort 9");
    expect(page.text()).not.toContain("Ort 2276");
    expect(page.text()).toContain("keine Kennzahlen");
    expect(page.text()).toContain("1.204 von 25.000");
  });

  it("reads the filters from the URL and offers to reset them", async () => {
    const page = await mountPage(PAGE, answers(list([], { count: 12 })), {
      query: { q: "foto", untagged: "1" },
    });

    expect(page.text()).toContain("Kein Treffer für diesen Filter");
    await page.press("Filter zurücksetzen");
    expect(page.route.query).toEqual({});
  });

  it("refreshes the metrics for the confirmed ceiling", async () => {
    const page = await mountPage(PAGE, answers(list([keyword(1)])));

    await page.press("Kennzahlen aktualisieren");
    expect(page.text()).toContain("1.204 Keywords · erwartet 0,08 $");
    await page.press("Für höchstens 0,10 $ aktualisieren");

    expect(sent(page.calls)).toEqual([
      expect.objectContaining({
        url: `${BASE}/keyword-metrics/estimate`,
        body: { target: "saved", scope: "all" },
      }),
      expect.objectContaining({
        url: `${BASE}/keyword-metrics/refresh`,
        body: { target: "saved", scope: "all", maxCostUsd: 0.1 },
      }),
    ]);
    expect(page.text()).toContain("Alle Kennzahlen sind noch aktuell.");
  });

  it("shows units instead of dollars and sends no ceiling", async () => {
    const page = await mountPage(
      PAGE,
      answers(list([keyword(1)]), {
        ...QUOTE,
        expectedUsd: null,
        maxUsd: null,
        units: 40,
      }),
    );

    await page.press("Kennzahlen aktualisieren");
    expect(page.text()).toContain("40 Einheiten");
    expect(page.text()).not.toContain("$ aktualisieren");
    await page.press("Aktualisieren");

    expect(sent(page.calls).at(-1)).toMatchObject({
      url: `${BASE}/keyword-metrics/refresh`,
      body: { target: "saved", scope: "all" },
    });
    expect(sent(page.calls).at(-1)!.body).not.toHaveProperty("maxCostUsd");
  });

  it("works on the picked rows and deletes only after the question", async () => {
    const page = await mountPage(PAGE, answers(list([keyword(1), keyword(2)])));
    const [, first] = page.all((node) => node.props.type === "checkbox");

    await page.fire(first!, "onChange");
    expect(page.text()).toContain("1 ausgewählt");

    await page.press("Löschen");
    expect(page.text()).toContain("1 gespeichertes Keyword löschen?");
    expect(sent(page.calls)).toHaveLength(0);

    await page.fire(page.marked("data-confirm-delete")[0]!, "onClick");
    expect(sent(page.calls)).toEqual([
      expect.objectContaining({
        url: `${BASE}/saved-keywords/bulk-delete`,
        body: { ids: [1] },
      }),
    ]);
    expect(page.text()).not.toContain("ausgewählt");
  });

  it("does not track a selection across markets", async () => {
    const page = await mountPage(
      PAGE,
      answers(list([keyword(1), keyword(2, { locationCode: 9 })])),
    );
    const [all] = page.all((node) => node.props.type === "checkbox");

    await page.fire(all!, "onChange");
    await page.press("Tracken");

    expect(page.text()).toContain(
      "Die Auswahl enthält mehrere Märkte. Filtere zuerst nach Markt.",
    );
  });
});

/* RANKH-133: the closed note under a blocked trigger names whom to ask, once. */
describe("saved keywords while the account's cap is too low", () => {
  it("says so on the closed note and names whom to ask, once", async () => {
    const page = await mountPage(PAGE, answers(list([])), {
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
