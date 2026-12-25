/* Competitor discovery: its states, the paid body and what stays free. */
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  cleanupPages,
  mountPage,
  refusal,
  type Call,
} from "../test/domain-page";
import { accountLimitText } from "../utils/account-limit";

const row = (domain: string, status: string, shared: number) => ({
  domain,
  status,
  sharedKeywords: shared,
  avgPosition: 3.2,
  estimatedTraffic: 6480,
  providerVisibility: 0.412,
  trackedParent: null,
  generalSite: false,
});
const result = {
  market: {
    locationCode: 2276,
    locationName: "Germany",
    languageCode: "de",
  },
  keywordsUsed: ["a", "b"],
  resultTypes: ["organic", "local_pack"],
  domains: [
    row("rival.example", "new", 2),
    row("facebook.com", "new", 2),
    row("known.example", "tracked", 1),
    row("own.example", "own", 1),
    row("nope.example", "declined", 1),
  ],
  hiddenByBlocklist: 0,
  hiddenByExclusion: 0,
  stale: false,
  fetchedAt: "2026-12-01T10:00:00.000Z",
  searchCuid: "s1",
};
const PRICE = {
  expectedUsd: 0.024,
  maxUsd: 0.05,
  units: 1,
  cached: false,
};

const routes =
  (estimate: Record<string, unknown> = PRICE, run?: () => unknown) =>
  (call: Call) => {
    if (call.url.endsWith("/competitors/estimate")) return estimate;
    if (call.url.endsWith("/research/competitors")) {
      return run ? run() : result;
    }
    if (call.url.endsWith("/competitors/add")) {
      return {
        added: [{ domain: "rival.example", id: "c1" }],
        skipped: [],
        limit: 10,
      };
    }
    return undefined;
  };

async function search(estimate?: Record<string, unknown>, run?: () => unknown) {
  const page = await mountPage("competitors", routes(estimate, run));
  await page.type(page.one("data-keywords-input"), "B\na\n\nb");
  await page.submit();
  return page;
}

const domains = (page: Awaited<ReturnType<typeof search>>) =>
  page.byAttribute("data-domain").map((n) => n.props["data-domain"]);

afterEach(cleanupPages);

describe("competitor discovery", () => {
  it("starts with the form", async () => {
    const page = await mountPage("competitors", routes());

    expect(page.text()).toContain("Keywords, eins pro Zeile");
    expect(page.text()).toContain("0 von 100");
    expect(page.byAttribute("data-competitor-table")).toHaveLength(0);
  });

  it("names the account budget as the reason it is blocked", async () => {
    vi.stubGlobal("accountLimitText", accountLimitText);
    const rest = routes();
    const page = await mountPage("competitors", (call) =>
      call.url.endsWith("/spend")
        ? {
            state: "ok",
            scope: null,
            monthSpentUsd: 1,
            monthLimitUsd: 15,
            adhocCeilingPercent: 90,
            accountFreeUsedUp: { resumesOn: "2027-01-01" },
          }
        : rest(call),
    );

    expect(page.text()).toContain("Das Monatsbudget des Kontos ist verplant.");
    expect(page.text()).toContain("wieder ab 01.01.2027.");
    expect(page.text()).not.toContain("Das Monatslimit ist erreicht.");
  });

  it("asks for the price first and then buys with that ceiling", async () => {
    const page = await search();

    expect(page.text()).toContain("1 Abruf · 2 Keywords");
    expect(page.text()).toContain("Für 0,05 $ abrufen");
    expect(page.sent("/research/competitors")).toBeUndefined();

    await page.press(page.one("data-paid-confirm-button"));

    expect(page.sent("/research/competitors")).toEqual({
      keywords: ["a", "b"],
      locationCode: 2276,
      languageCode: "de",
      resultTypes: ["organic", "local_pack"],
      excludeDomains: [],
      useBlocklist: false,
      maxCostUsd: 0.05,
    });
    expect(page.text()).toContain("2 von 2");
    expect(page.text()).toContain("41,2 %");
    expect(page.text()).toContain("Bereits Wettbewerber");
  });

  it("hides platforms and declined domains without another request", async () => {
    const page = await search();
    await page.press(page.one("data-paid-confirm-button"));

    expect(domains(page)).toEqual([
      "rival.example",
      "known.example",
      "own.example",
    ]);
    expect(page.text()).toContain("1 ausgeblendet");
    expect(page.text()).toContain("1 abgelehnte anzeigen");

    const before = page.calls.length;
    await page.press(page.one("data-show-hidden"));

    expect(domains(page)).toContain("facebook.com");
    expect(page.calls).toHaveLength(before);
  });

  it("adds a domain to the board", async () => {
    const page = await search();
    await page.press(page.one("data-paid-confirm-button"));

    await page.press(page.byAttribute("data-add")[0]!);

    expect(page.sent("/competitors/add")).toEqual({
      domains: ["rival.example"],
    });
    expect(page.byAttribute("data-add")).toHaveLength(0);
  });

  it("names no amount and sends no ceiling while amounts are hidden", async () => {
    const page = await search({
      expectedUsd: null,
      maxUsd: null,
      units: 1,
      cached: false,
    });

    expect(page.text()).not.toContain("$");
    await page.press(page.one("data-paid-confirm-button"));

    expect(page.sent("/research/competitors")).not.toHaveProperty("maxCostUsd");
  });

  it("says when the providers have nothing for the keywords", async () => {
    const page = await search(undefined, () => ({ ...result, domains: [] }));
    await page.press(page.one("data-paid-confirm-button"));

    expect(page.text()).toContain(
      "Zu diesen Keywords liegen im Markt Deutschland keine Daten vor.",
    );
  });

  it("shows loading and keeps the form after a failure", async () => {
    const waiting = await search(undefined, () => new Promise(() => {}));
    await waiting.press(waiting.one("data-paid-confirm-button"));
    expect(waiting.byAttribute("data-table-skeleton")).toHaveLength(1);
    cleanupPages();

    const failed = await search(undefined, () => {
      throw refusal(503, { code: "provider_failed" });
    });
    await failed.press(failed.one("data-paid-confirm-button"));
    expect(failed.byAttribute("data-paid-retry")).toHaveLength(1);
    expect(failed.byAttribute("data-keywords-input")).toHaveLength(1);
  });
});
