import { describe, expect, it } from "vitest";

import de from "../../i18n/locales/de";
import type { UrlInspectionRecord } from "../../shared/types/inspection";
import { englishT, germanT } from "../test/locale-t";
import {
  canonicalDiffers,
  COVERAGE_LABELS,
  coverageKey,
  coverageLabel,
  googleStatus,
  inspectionHistory,
  inspectionProblem,
  inspectionValue,
  richResultLabel,
} from "./google-index";

describe("coverageLabel", () => {
  it.each([
    ["Submitted and indexed", "Gesendet und indexiert"],
    [
      "Indexed, not submitted in sitemap",
      "Indexiert, nicht in Sitemap gesendet",
    ],
    [
      "Indexed, though blocked by robots.txt",
      "Indexiert, obwohl durch robots.txt blockiert",
    ],
    ["Page with redirect", "Seite mit Weiterleitung"],
    ["Blocked by robots.txt", "Durch robots.txt blockiert"],
    ["Not found (404)", "Nicht gefunden (404)"],
    ["Soft 404", "Soft 404"],
    ["Server error (5xx)", "Serverfehler (5xx)"],
    ["Redirect error", "Weiterleitungsfehler"],
    ["Crawled - currently not indexed", "Gecrawlt, zurzeit nicht indexiert"],
    [
      "Discovered - currently not indexed",
      "Von Google entdeckt, zurzeit nicht indexiert",
    ],
    [
      "Duplicate without user-selected canonical",
      "Duplikat, ohne eigene Canonical-Angabe",
    ],
    [
      "Duplicate, Google chose different canonical than user",
      "Duplikat, Google hat eine andere Seite gewählt",
    ],
    [
      "Alternate page with proper canonical tag",
      "Alternative Seite mit richtigem kanonischen Tag",
    ],
    [
      "Blocked due to unauthorized request (401)",
      "Aufgrund einer nicht autorisierten Anfrage blockiert (401)",
    ],
    [
      "Blocked due to access forbidden (403)",
      "Aufgrund von verbotenem Zugriff blockiert (403)",
    ],
    [
      "Blocked due to other 4xx issue",
      "Aufgrund eines anderen 4xx-Problems blockiert",
    ],
    ["URL is unknown to Google", "URL ist Google nicht bekannt"],
  ])("words %s", (english, german) => {
    expect(coverageLabel(english, germanT)).toBe(german);
  });

  it("matches both quote styles of the noindex state", () => {
    const german = "Ausgeschlossen durch „noindex“-Tag";
    expect(coverageLabel("Excluded by 'noindex' tag", germanT)).toBe(german);
    expect(coverageLabel("Excluded by ‘noindex’ tag", germanT)).toBe(german);
  });

  it("falls back to the raw string, and to unknown for none", () => {
    expect(coverageLabel("Something new from Google", germanT)).toBe(
      "Something new from Google",
    );
    expect(coverageLabel(null, germanT)).toBe("unbekannt");
  });

  it("words a state in English for an English page", () => {
    expect(coverageLabel("Submitted and indexed", englishT)).toBe(
      "Submitted and indexed",
    );
    expect(coverageLabel("Page with redirect", englishT)).toBe(
      "Page with redirect",
    );
    expect(coverageLabel(null, englishT)).toBe("unknown");
  });
});

describe("richResultLabel", () => {
  it("words the known types and keeps others as sent", () => {
    expect(richResultLabel("Breadcrumbs", germanT)).toBe("Navigationspfade");
    expect(richResultLabel("Product snippets", germanT)).toBe(
      "Produkt-Snippets",
    );
    expect(richResultLabel("Merchant listings", germanT)).toBe(
      "Händlereinträge",
    );
    expect(richResultLabel("FAQ", germanT)).toBe("FAQ");
    expect(richResultLabel("Review snippets", germanT)).toBe(
      "Rezensions-Snippets",
    );
    expect(richResultLabel("Videos", germanT)).toBe("Videos");
  });

  it("names the known types in English for an English page", () => {
    expect(richResultLabel("Breadcrumbs", englishT)).toBe("Breadcrumbs");
    expect(richResultLabel("Review snippets", englishT)).toBe(
      "Review snippets",
    );
  });
});

describe("one word per Google status", () => {
  it("maps the verdicts", () => {
    expect(
      ["PASS", "PARTIAL", "NEUTRAL", "FAIL", null].map(googleStatus),
    ).toEqual(["indexed", "indexed", "notIndexed", "error", "unknown"]);
  });

  it("has the same German coverage wording in the locale file", () => {
    for (const [state, german] of Object.entries(COVERAGE_LABELS)) {
      const key = coverageKey(state);
      expect(de.googleIndex.coverage).toHaveProperty(key!, german);
    }
    expect(coverageKey("Something new")).toBeNull();
  });

  it("reads the problem of a result", () => {
    expect(inspectionProblem({ status: "ok" })).toBeNull();
    expect(
      inspectionProblem({
        status: "quota_exceeded",
        messageKey: "urlInspection.quotaMinute",
      }),
    ).toBe("minute");
    expect(
      inspectionProblem({
        status: "failed",
        messageKey: "urlInspection.permissionDenied",
      }),
    ).toBe("permission");
  });

  it("shows unknown and new enum values honestly", () => {
    const t = (key: string) => key;
    expect(inspectionValue(t, "crawledAs", "MOBILE")).toBe(
      "googleIndex.values.crawledAs.MOBILE",
    );
    expect(inspectionValue(t, "crawledAs", "SOMETHING")).toBe("SOMETHING");
    expect(inspectionValue(t, "crawledAs", null)).toBe(
      "googleIndex.values.unknown",
    );
  });

  it("compares canonicals without the trailing slash", () => {
    const base = { url: "https://a.de/x", userCanonical: null };
    expect(
      canonicalDiffers({ ...base, googleCanonical: "https://a.de/x/" }),
    ).toBe(false);
    expect(
      canonicalDiffers({ ...base, googleCanonical: "https://a.de/y" }),
    ).toBe(true);
  });

  it("builds the history from what changed", () => {
    const record = (
      inspectedAt: string,
      coverageState: string,
      changedFields: string[],
    ) =>
      ({
        inspectedAt,
        coverageState,
        changedFields,
      }) as unknown as UrlInspectionRecord;
    const records = [
      record("3", "b", ["coverage_state"]),
      record("2", "a", []),
      record("1", "a", []),
    ];
    const history = inspectionHistory(records, true);
    expect(history.changes).toEqual([
      { field: "coverage_state", at: "3", from: "a", to: "b" },
    ]);
    expect(history.first?.inspectedAt).toBe("1");
    expect(history.unchanged).toBe(1);
    expect(inspectionHistory(records, false).first).toBeNull();
  });
});
