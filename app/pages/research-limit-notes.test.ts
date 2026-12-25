/* RANKH-133: what the research pages say when the account's cap stops a paid
   request. Competitors, domain and keyword gap read it from the shared project
   spend and show it in their own note, with whom to ask for a limit that never
   ends by waiting (a cap too low, or reached with nothing left to wait for). */
import { afterEach, describe, expect, it } from "vitest";

import { cleanupPages, mountPage, SPEND } from "../test/domain-page";

const ASK = "Nur ein Rankheld-Admin kann das Ausgabenlimit ändern.";
const REACHED = {
  ...SPEND,
  state: "reached",
  scope: "account_month",
  limitEndsOn: null,
  accountTooSmall: false,
  accountFreeUsedUp: null,
};

type Spend = Record<string, unknown>;
const PAGES = ["competitors", "domain", "keyword-gap"] as const;

async function open(page: (typeof PAGES)[number], spend: Spend, admin = false) {
  return mountPage(
    page,
    (call) =>
      call.url.endsWith("/spend") ? { ...SPEND, ...spend } : undefined,
    {},
    { admin },
  );
}

const asked = (page: Awaited<ReturnType<typeof open>>) =>
  page.byAttribute("data-ask-admin").length;
const said = (page: Awaited<ReturnType<typeof open>>, sentence: string) =>
  page.text().split(sentence).length - 1;

afterEach(cleanupPages);

describe.each(PAGES)("research %s while the account's cap stops it", (name) => {
  it("a cap too low says so once, with whom to ask", async () => {
    const page = await open(name, { ...REACHED, accountTooSmall: true });

    expect(said(page, "Das Ausgabenlimit reicht nicht.")).toBe(1);
    expect(said(page, ASK)).toBe(1);
    expect(asked(page)).toBe(1);
    expect(page.text()).not.toMatch(/Pausiere|verbraucht|verplant/);
  });

  it("a cap that is used up and never ends says used up, then whom to ask, not to pause", async () => {
    const page = await open(name, REACHED);

    expect(said(page, "Das Monatsbudget des Kontos ist verbraucht.")).toBe(1);
    expect(said(page, ASK)).toBe(1);
    expect(page.text()).not.toMatch(/Pausiere|Weiter ab/);
    expect(page.text()).not.toContain("reicht nicht");
  });

  it("a used up cap that ends on a day names it and asks nobody", async () => {
    const page = await open(name, { ...REACHED, limitEndsOn: "2027-01-01" });

    expect(page.text()).toContain("Weiter ab 01.01.2027.");
    expect(asked(page)).toBe(0);
    expect(page.text()).not.toMatch(/Pausiere/);
  });

  it("keeps the advice to pause where it frees budget: planned rankings fill the cap", async () => {
    const page = await open(name, {
      ...SPEND,
      accountFreeUsedUp: { resumesOn: null },
    });

    expect(page.text()).toContain("Das Monatsbudget des Kontos ist verplant.");
    expect(page.text()).toContain("Pausiere Keywords");
    expect(asked(page)).toBe(0);
  });

  it("offers an admin the way to change the limit", async () => {
    const page = await open(name, { ...REACHED, accountTooSmall: true }, true);

    expect(page.byAttribute("data-change-limit")).toHaveLength(1);
    expect(asked(page)).toBe(0);
  });
});
