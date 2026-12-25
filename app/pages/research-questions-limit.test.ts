/* RANKH-133, research "Fragen": the page shows its own note when the account's
   cap stops a lookup, with whom to ask for a limit that never ends by waiting.
   The confirm bar's closed note stays off while that note is up, so the
   sentence is never twice on the page. */
import { afterEach, describe, expect, it, vi } from "vitest";

import { BASE, mountPage, SPEND, type Answer } from "../test/research-page";

const PAGE = "app/pages/project/[project]/research/questions.vue";
const ASK = "Nur ein Rankheld-Admin kann das Ausgabenlimit ändern.";
const REACHED = {
  ...SPEND,
  state: "reached",
  scope: "account_month",
  limitEndsOn: null,
  accountTooSmall: false,
};

const answers: Answer = (call) => {
  if (call.url === `${BASE}/serp-defaults`) {
    return { defaultSerpLocationCode: 2276, defaultSerpLanguageCode: "de" };
  }
  if (call.url === "/api/dataforseo/locations/countries") {
    return {
      countries: [
        { locationCode: 2276, locationName: "Germany", countryIsoCode: "DE" },
      ],
    };
  }
  if (call.url.endsWith("/research/searches")) {
    return { searches: [], providerConfigured: true };
  }
  return {};
};

const open = (spend: Record<string, unknown>, admin = false) =>
  mountPage(PAGE, answers, { spend, admin });
const times = (text: string, sentence: string) =>
  text.split(sentence).length - 1;

afterEach(() => vi.unstubAllGlobals());

describe("research questions while the account's cap stops it", () => {
  it("a cap too low says so once, with whom to ask", async () => {
    const page = await open({ ...REACHED, accountTooSmall: true });

    expect(times(page.text(), "Das Ausgabenlimit reicht nicht.")).toBe(1);
    expect(times(page.text(), ASK)).toBe(1);
    expect(page.marked("data-ask-admin")).toHaveLength(1);
  });

  it("a used up cap that never ends says used up, then whom to ask, not to pause", async () => {
    const page = await open(REACHED);

    expect(
      times(page.text(), "Das Monatsbudget des Kontos ist verbraucht."),
    ).toBe(1);
    expect(times(page.text(), ASK)).toBe(1);
    expect(page.text()).not.toMatch(/Pausiere|Weiter ab/);
  });

  it("a used up cap that ends on a day names it and asks nobody", async () => {
    const page = await open({ ...REACHED, limitEndsOn: "2027-01-01" });

    expect(page.text()).toContain("Weiter ab 01.01.2027.");
    expect(page.marked("data-ask-admin")).toHaveLength(0);
  });

  it("keeps the advice to pause where it frees budget", async () => {
    const page = await open({
      ...SPEND,
      accountFreeUsedUp: { resumesOn: null },
    });

    expect(page.text()).toContain("Das Monatsbudget des Kontos ist verplant.");
    expect(page.text()).toContain("Pausiere Keywords");
    expect(page.marked("data-ask-admin")).toHaveLength(0);
  });

  it("offers an admin the way to change the limit", async () => {
    const page = await open({ ...REACHED, accountTooSmall: true }, true);

    expect(page.marked("data-change-limit")).toHaveLength(1);
    expect(page.marked("data-ask-admin")).toHaveLength(0);
  });

  it("shows the closed note when only the own-orders share is used up", async () => {
    const page = await open({ ...SPEND, monthSpentUsd: 14, monthLimitUsd: 15 });

    expect(page.text()).toContain("Eigene Aufträge sind gesperrt.");
    expect(times(page.text(), "Eigene Aufträge sind gesperrt.")).toBe(1);
  });
});
