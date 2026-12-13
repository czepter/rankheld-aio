/* The import dialog: the free check, the paid import and the free one. */
import { afterEach, describe, expect, it, vi } from "vitest";

import { BASE, mountPage, settle, type Answer } from "../../test/research-page";

const DIALOG = "app/components/app/KeywordImportDialog.vue";
const IMPORT = `${BASE}/saved-keywords/import`;

const preview = (estimate: object) => ({
  counts: { new: 2, existing: 0, duplicate: 1, invalid: 0, over_limit: 0 },
  rows: [
    {
      row: 3,
      keyword: "a",
      status: "duplicate",
      reason: "repeated_in_input",
    },
  ],
  headerSkipped: false,
  market: { locationCode: 2276, languageCode: "de" },
  tag: null,
  remaining: 100,
  limit: 25_000,
  newSample: [
    { row: 1, keyword: "erstes neues" },
    { row: 2, keyword: "zweites neues" },
  ],
  tagLinksSkipped: 0,
  estimate: { assumptions: [], keywords: 2, ...estimate },
});

const RESULT = {
  counts: { new: 2, existing: 0, duplicate: 1, invalid: 0, over_limit: 0 },
  rows: [],
  headerSkipped: false,
  refresh: null,
  refreshSkipped: null,
  tagLinksSkipped: 0,
};

const answers =
  (estimate: object): Answer =>
  ({ url }) =>
    url === `${IMPORT}/preview` ? preview(estimate) : RESULT;

const mountDialog = (answer: Answer) =>
  mountPage(DIALOG, answer, {
    props: {
      open: true,
      projectId: "p",
      locationCode: 2276,
      languageCode: "de",
      tags: [],
    },
  });

type Page = Awaited<ReturnType<typeof mountPage>>;

async function check(page: Page) {
  const box = page.all((node) => node.tag === "textarea")[0]!;
  await page.fire(box, "onInput", { target: { value: "a\nb\na" } });
  await page.press("Prüfen");
  await settle();
}

const imported = (page: Page) =>
  page.calls.filter((call) => call.url === IMPORT);

const INPUT = {
  text: "a\nb\na",
  format: "lines",
  locationCode: 2276,
  languageCode: "de",
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("keyword import dialog", () => {
  it("shows the first new keywords before anything is written", async () => {
    const page = await mountDialog(
      answers({ expectedUsd: 0.09, maxUsd: 0.11, units: 1 }),
    );

    await check(page);

    expect(page.marked("data-new-row")).toHaveLength(2);
    expect(page.text()).toContain("erstes neues");
    expect(page.text()).toContain("doppelt in der Eingabe");
    expect(imported(page)).toHaveLength(0);
  });

  it("asks for no preview once it is gone", async () => {
    const page = await mountDialog(
      answers({ expectedUsd: 0.09, maxUsd: 0.11, units: 1 }),
    );
    const box = page.all((node) => node.tag === "textarea")[0]!;
    await page.fire(box, "onInput", { target: { value: "a" } });

    page.unmount();
    await new Promise((resolve) => setTimeout(resolve, 600));

    expect(page.calls.filter((call) => call.url.endsWith("preview"))).toEqual(
      [],
    );
  });

  it("imports with metrics for the confirmed ceiling", async () => {
    const page = await mountDialog(
      answers({ expectedUsd: 0.09, maxUsd: 0.11, units: 1 }),
    );

    await check(page);
    await page.press("Für höchstens 0,11 $ importieren");

    expect(imported(page).map((call) => call.body)).toEqual([
      { ...INPUT, fetchMetrics: true, maxCostUsd: 0.11 },
    ]);
    expect(page.text()).toContain("Import abgeschlossen");
  });

  it("sends `confirmed` and no ceiling when the owner sees no amounts", async () => {
    const page = await mountDialog(
      answers({ expectedUsd: null, maxUsd: null, units: 2 }),
    );

    await check(page);
    await page.press("Importieren");

    expect(imported(page).map((call) => call.body)).toEqual([
      { ...INPUT, fetchMetrics: true, confirmed: true },
    ]);
  });

  it("imports without metrics without a cost bar", async () => {
    const page = await mountDialog(
      answers({ expectedUsd: 0.09, maxUsd: 0.11, units: 1 }),
    );
    const box = page.all((node) => node.props.type === "checkbox")[0]!;
    await page.fire(box, "onChange", { target: { checked: false } });

    await check(page);
    await page.press("2 Keywords importieren");

    expect(imported(page).map((call) => call.body)).toEqual([
      { ...INPUT, fetchMetrics: false },
    ]);
  });
});
