/* The SERP preview page: the paid load, the stored previews and what a stored
   one shows. */
import { afterEach, describe, expect, it, vi } from "vitest";

import { BASE, mountPage, type Answer, SPEND } from "../test/research-page";

const PAGE = "app/pages/project/[project]/research/serp-preview.vue";

const PREVIEW = {
  cuid: "v1",
  state: "completed",
  keyword: "hochzeitsfotograf jena",
  market: { locationCode: 9, languageCode: "de" },
  device: "desktop",
  depth: 10,
  readsRequested: 1,
  readsOk: 1,
  readsFailed: 0,
  rows: [],
  features: [],
  featureItems: [],
  ownDomain: "beispiel-studio.de",
  ownRank: null,
  failureReason: null,
  createdAt: "2026-12-11T13:05:00.000Z",
  completedAt: "2026-12-11T13:05:00.000Z",
};

const ENTRY = {
  cuid: "v1",
  keyword: "neugeborenenfotos ideen",
  market: { locationCode: 9, languageCode: "de" },
  device: "mobile",
  depth: 100,
  state: "failed",
  readsRequested: 1,
  readsOk: 0,
  createdAt: "2026-12-04T15:40:00.000Z",
  completedAt: null,
};

const QUOTE = {
  expectedUsd: 0.0006,
  maxUsd: 0.0006,
  units: 1,
  assumptions: [],
  cached: false,
};

const answers =
  (recent: unknown[] = [], quote: object = QUOTE): Answer =>
  ({ url, method }) => {
    if (url === `${BASE}/serp-defaults`) {
      return { defaultSerpLocationCode: 9, defaultSerpLanguageCode: "de" };
    }
    if (url === `${BASE}/serp-previews/estimate`) return quote;
    if (url === `${BASE}/serp-previews/v1`) return PREVIEW;
    if (url === `${BASE}/serp-previews`) {
      return method === "GET"
        ? recent
        : { created: true, cached: false, preview: PREVIEW };
    }
    return {};
  };

const type = async (
  page: Awaited<ReturnType<typeof mountPage>>,
  value: string,
) => {
  const input = page.all((node) => node.props.id === "preview-keyword")[0]!;
  await page.fire(input, "onInput", { target: { value } });
};
const submit = async (page: Awaited<ReturnType<typeof mountPage>>) => {
  const form = page.all((node) => node.tag === "form")[0]!;
  await page.fire(form, "onSubmit", { preventDefault: () => {} });
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("SERP preview page", () => {
  it("has no result and no list at first", async () => {
    const page = await mountPage(PAGE, answers());

    expect(page.text()).toContain("Noch keine Vorschauen.");
    expect(page.marked("data-result")).toHaveLength(0);
  });

  it("says so when the list cannot be loaded", async () => {
    const page = await mountPage(PAGE, (call) => {
      if (call.url === `${BASE}/serp-previews`) throw new Error("down");
      return answers()(call);
    });

    expect(page.text()).toContain("Die Liste konnte nicht geladen werden.");
  });

  it("loads a preview for the confirmed price", async () => {
    const page = await mountPage(PAGE, answers());

    await type(page, "  hochzeitsfotograf jena ");
    await submit(page);
    expect(page.text()).toContain(
      "Top 10 · dauert meist etwa 5 Minuten, manchmal bis zu 45",
    );
    await page.press("Für 0,0006 $ laden");

    const body = {
      keyword: "hochzeitsfotograf jena",
      locationCode: 9,
      languageCode: "de",
      device: "desktop",
      depth: 10,
    };
    expect(page.calls).toContainEqual({
      url: `${BASE}/serp-previews`,
      method: "POST",
      body: { ...body, maxCostUsd: 0.0006 },
    });
    expect(page.marked("data-result")).toHaveLength(1);
  });

  it("sends no ceiling when the owner sees no amounts", async () => {
    const page = await mountPage(
      PAGE,
      answers([], { ...QUOTE, expectedUsd: null, maxUsd: null }),
    );

    await type(page, "fotograf");
    await submit(page);
    await page.press("Laden");

    const post = page.calls.find(
      (call) => call.url === `${BASE}/serp-previews` && call.method === "POST",
    );
    expect(post!.body).not.toHaveProperty("maxCostUsd");
  });

  it("opens a stored preview without a price and fills the form", async () => {
    const page = await mountPage(PAGE, answers([ENTRY]));

    expect(page.text()).toContain("Ort 9 · Mobil");
    expect(page.text()).toContain("fehlgeschlagen");
    await page.fire(page.marked("data-recent")[0]!, "onClick");

    const input = page.all((node) => node.props.id === "preview-keyword")[0]!;
    expect(input.props.value).toBe("neugeborenenfotos ideen");
    expect(page.marked("data-result")).toHaveLength(1);
    expect(page.calls.filter((call) => call.method === "POST")).toHaveLength(0);
  });
});

/* RANKH-133: the closed note under a blocked trigger names whom to ask, once. */
describe("serp preview while the account's cap is too low", () => {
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
