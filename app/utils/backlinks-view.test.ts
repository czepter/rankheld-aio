import { describe, expect, it } from "vitest";

import { germanT } from "../test/locale-t";
import type {
  BacklinkHistoryPoint,
  BacklinkSnapshot,
} from "../../shared/types/backlinks";
import {
  ageOf,
  confirmCopy,
  defaultView,
  draftFromFilters,
  emptyDraft,
  failureFromData,
  failureText,
  filtersFromDraft,
  gateOf,
  growthRows,
  newLostRows,
  pagerItems,
  pathOf,
  spamSteps,
  tableBody,
  viewChange,
} from "./backlinks-view";

const target = { target: "example.org", scope: "subdomains" as const };

describe("table requests", () => {
  it("sends the mode for links only and leaves empty filters out", () => {
    expect(tableBody(target, defaultView("links", false))).toEqual({
      target: "example.org",
      scope: "subdomains",
      includeSpam: false,
      page: 1,
      pageSize: 50,
      sort: { key: "firstSeen", dir: "desc" },
      mode: "one_per_domain",
    });
    expect(tableBody(target, defaultView("pages", true))).not.toHaveProperty(
      "mode",
    );
  });

  it("names the confirm bar by what changes", () => {
    const shown = defaultView("links", false);
    const title = (patch: object, from: typeof shown | null = shown) => {
      const next = { ...shown, ...patch };
      const { title: key, params } = confirmCopy(viewChange(from, next), next);
      return germanT(key, params);
    };
    expect(title({}, null)).toBe("Erste 50 Zeilen laden");
    expect(title({ page: 2 })).toBe("Seite 2 laden");
    expect(title({ includeSpam: true })).toBe("Mit Spam-Links neu laden");
    expect(title({ mode: "all" })).toBe("Alle Links laden");
    expect(title({ filters: { hideLost: true } })).toBe("Filter anwenden");
    expect(title({ sort: { key: "spamScore", dir: "asc" } })).toBe(
      "Neu sortieren",
    );
    expect(title({})).toBe("Neu abrufen");
  });
});

describe("filters", () => {
  it("turns the drafts into the filters of each table and back", () => {
    const draft = {
      ...emptyDraft(),
      include: "blog magazin",
      domainRank: "min:40",
      spam: "max:10",
      follow: "nofollow",
      hideLost: true,
    };
    const links = filtersFromDraft("links", draft);
    expect(links).toEqual({
      include: ["blog", "magazin"],
      sourceDomainRank: { min: 40 },
      spamScore: { max: 10 },
      follow: "nofollow",
      hideLost: true,
    });
    expect(filtersFromDraft("links", draftFromFilters(links))).toEqual(links);
    expect(filtersFromDraft("referring_domains", draft)).toEqual({
      include: ["blog", "magazin"],
      rank: { min: 40 },
      spamScore: { max: 10 },
    });
    expect(
      filtersFromDraft("pages", {
        ...emptyDraft(),
        include: " /blog ",
        backlinks: "min:10",
        onlyBroken: true,
      }),
    ).toEqual({ search: "/blog", backlinks: { min: 10 }, onlyBroken: true });
  });

  it("offers a spam minimum only while spam links are shown", () => {
    expect(spamSteps(false)).not.toContain("min:40");
    expect(spamSteps(true)).toContain("min:40");
  });
});

const point = (month: string, backlinks: number): BacklinkHistoryPoint => ({
  month,
  date: `${month}-28`,
  backlinks,
  referringDomains: 1,
  newBacklinks: 5,
  lostBacklinks: 2,
  newReferringDomains: null,
  lostReferringDomains: null,
});

const snapshot = (
  day: string,
  source: BacklinkSnapshot["source"],
  backlinks: number,
) => ({ day, source, backlinks, referringDomains: 3 }) as BacklinkSnapshot;

describe("charts", () => {
  it("puts the own recording behind the provider months", () => {
    const rows = growthRows(
      [point("2026-10", 100), point("2026-11", 110)],
      [
        snapshot("2026-09-28", "provider_history", 90),
        snapshot("2026-12-09", "scheduled", 130),
        snapshot("2026-11-28", "manual", 115),
      ],
      "backlinks",
    );
    expect(rows).toEqual([
      { date: "2026-10-28", value: 100, recorded: false },
      { date: "2026-11-28", value: 115, recorded: true },
      { date: "2026-12-09", value: 130, recorded: true },
    ]);
  });

  it("leaves a month without any new or lost figure out", () => {
    expect(newLostRows([point("2026-11", 1)], "backlinks")).toEqual([
      { month: "2026-11", added: 5, lost: 2 },
    ]);
    expect(newLostRows([point("2026-11", 1)], "referringDomains")).toEqual([]);
  });
});

describe("dates, pages and failures", () => {
  it("shows the date once an answer is a day old", () => {
    const now = new Date("2026-12-13T12:00:00Z");
    expect(ageOf("2026-12-13T11:48:00Z", now, "de")).toEqual({
      key: "minutes",
      count: 12,
    });
    expect(ageOf("2026-12-08T10:00:00Z", now, "de")).toEqual({
      key: "date",
      date: "08.12.2026",
    });
  });

  it("keeps the current page in the pager", () => {
    expect(pagerItems(1, 6)).toEqual([1, 2, 3, null, 6]);
    expect(pagerItems(4, 9)).toEqual([1, null, 3, 4, 5, null, 9]);
    expect(pagerItems(2, 3)).toEqual([1, 2, 3]);
  });

  it("shows the path of an address", () => {
    expect(pathOf("https://example.org/a/b?c=1")).toBe("/a/b?c=1");
    expect(pathOf("not an address")).toBe("not an address");
  });

  it("words the failures it knows and names the two page gates", () => {
    const failure = failureFromData({
      data: { code: "too_many_filters", count: 10, limit: 8 },
    });
    const text = failureText(failure)!;
    expect(germanT(text.key, text.params)).toBe(
      "Höchstens 8 Bedingungen sind möglich, hier sind es 10. Entferne 2.",
    );
    expect(
      failureText({ code: "invalid_target", reason: "ip_address" }),
    ).toEqual({ key: "research.target.reason.ip_address" });
    expect(failureText({ code: "something_else" })).toBeUndefined();
    expect(gateOf("backlinks_not_enabled")).toBe("enabled");
    expect(gateOf("provider_not_configured")).toBe("provider");
    expect(gateOf("backlinks_not_activated")).toBeNull();
  });
});
