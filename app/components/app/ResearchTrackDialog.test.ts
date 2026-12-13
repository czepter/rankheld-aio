/* "Keywords tracken": the price per month, the one-time ceiling that is sent and
   the case with nothing to add. */
import { afterEach, describe, expect, it, vi } from "vitest";

import { BASE, mountPage, type Answer } from "../../test/research-page";

const DIALOG = "app/components/app/ResearchTrackDialog.vue";

const estimate = (over: object = {}) => ({
  newKeywords: 2,
  monthly: { typicalUsd: 0.1, worstCaseUsd: 0.22 },
  estimate: { expectedUsd: 0.003, maxUsd: 0.007, units: 2, assumptions: [] },
  ...over,
});

const answers =
  (quote: object): Answer =>
  ({ url }) =>
    url === `${BASE}/serp-cost-estimate` ? quote : { created: 2 };

const mountDialog = (answer: Answer) =>
  mountPage(DIALOG, answer, {
    props: {
      open: true,
      projectId: "p",
      keywords: ["a", "b"],
      locationCode: 9,
      languageCode: "de",
      subtitle: "2 Keywords aus der Recherche",
    },
  });

const INPUT = { keywords: ["a", "b"], locationCode: 9, languageCode: "de" };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("research track dialog", () => {
  it("shows the month and sends the one-time ceiling", async () => {
    const page = await mountDialog(answers(estimate()));

    expect(page.text()).toContain("Pro Monat üblich");
    await page.press("Für höchstens 0,22 $ tracken");

    expect(page.calls.at(-1)).toEqual({
      url: `${BASE}/tracked-keywords`,
      method: "POST",
      body: { ...INPUT, maxCostUsd: 0.007 },
    });
  });

  it("sends `confirmed` and no ceiling when the owner sees no amounts", async () => {
    const page = await mountDialog(
      answers(
        estimate({
          monthly: null,
          estimate: {
            expectedUsd: null,
            maxUsd: null,
            units: 2,
            assumptions: [],
          },
        }),
      ),
    );

    expect(page.text()).not.toContain("$");
    await page.press("Tracken");

    expect(page.calls.at(-1)!.body).toEqual({ ...INPUT, confirmed: true });
  });

  it("does not start by itself when nothing is new", async () => {
    const page = await mountDialog(answers(estimate({ newKeywords: 0 })));

    expect(page.text()).toContain("Diese Keywords werden schon getrackt.");
    expect(
      page.calls.filter((call) => call.url.endsWith("tracked-keywords")),
    ).toHaveLength(0);
  });
});
