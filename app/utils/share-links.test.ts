import { describe, expect, it } from "vitest";

import de from "../../i18n/locales/de";
import en from "../../i18n/locales/en";
import { germanT } from "../test/locale-t";
import {
  linksOfPage,
  shareLinkHistory,
  shareLinkSummary,
  sharedPagePath,
} from "./share-links";
import type { ShareLink } from "../../shared/types/share";

const link = (over: Partial<ShareLink> = {}): ShareLink => ({
  cuid: "l",
  view: "serp_keyword",
  areas: null,
  targetLabel: "seo",
  targetId: "k1",
  periodDays: 90,
  locale: "de",
  status: "active",
  createdAt: "2026-11-16T10:00:00.000Z",
  expiresAt: "2027-02-14T10:00:00.000Z",
  lastAccessedAt: null,
  ...over,
});

describe("share links", () => {
  it("lists only the open links of one page", () => {
    const links = [
      link({ cuid: "a" }),
      link({ cuid: "b", targetId: "k2" }),
      link({ cuid: "c", status: "revoked" }),
      link({ cuid: "d", status: "expired" }),
      link({ cuid: "e", view: "serp_group" }),
      link({ cuid: "f", view: "serp_overview", targetId: null }),
    ];
    const cuids = (list: ShareLink[]) => list.map((item) => item.cuid);
    expect(cuids(linksOfPage(links, "serp_keyword", "k1"))).toEqual(["a"]);
    expect(cuids(linksOfPage(links, "serp_group", "k1"))).toEqual(["e"]);
    expect(cuids(linksOfPage(links, "serp_overview"))).toEqual(["f"]);
  });

  it("says what a link covers and when it was opened", () => {
    expect(shareLinkSummary(germanT, "de", link())).toBe(
      "90 Tage · Deutsch · bis 14.02.2027",
    );
    expect(shareLinkSummary(germanT, "de", link({ expiresAt: null }))).toBe(
      "90 Tage · Deutsch · ohne Ablauf",
    );
    expect(shareLinkHistory(germanT, "de", link())).toBe(
      "Erstellt 16.11.2026 · noch nie geöffnet",
    );
    expect(
      shareLinkHistory(
        germanT,
        "de",
        link({ lastAccessedAt: "2026-11-20T10:00:00.000Z" }),
      ),
    ).toBe("Erstellt 16.11.2026 · zuletzt geöffnet 20.11.2026");
  });

  it("names the areas of a project link first", () => {
    const project = link({
      view: "project",
      areas: ["search_performance", "serp_tracking"],
      targetId: null,
      targetLabel: null,
    });
    expect(shareLinkSummary(germanT, "de", project)).toBe(
      "SERP Tracking, Search Performance · 90 Tage · Deutsch · bis 14.02.2027",
    );
    expect(linksOfPage([link(), project], "project")).toEqual([project]);
    expect(sharedPagePath("p", project)).toBe("/project/p");
  });

  it("leads to the app's own page", () => {
    expect(sharedPagePath("p", link())).toBe(
      "/project/p/serp-tracking/rankings/k1",
    );
    expect(sharedPagePath("p", link({ view: "serp_group" }))).toBe(
      "/project/p/serp-tracking/keywords/groups/k1",
    );
    expect(
      sharedPagePath("p", link({ view: "serp_overview", targetId: null })),
    ).toBe("/project/p/serp-tracking");
  });

  it("has the same sharing keys in German and English", () => {
    const flatten = (value: unknown, prefix = ""): string[] =>
      value && typeof value === "object"
        ? Object.entries(value).flatMap(([key, child]) =>
            flatten(child, `${prefix}.${key}`),
          )
        : [prefix];
    expect(flatten(de.sharing).sort()).toEqual(flatten(en.sharing).sort());
  });
});
