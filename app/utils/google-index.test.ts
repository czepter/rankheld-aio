import { describe, expect, it } from "vitest";

import { coverageLabel, richResultLabel } from "./google-index";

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
    ["Crawled - currently not indexed", "Gecrawlt – zurzeit nicht indexiert"],
    [
      "Discovered - currently not indexed",
      "Gefunden – zurzeit nicht indexiert",
    ],
    [
      "Duplicate without user-selected canonical",
      "Duplikat – vom Nutzer nicht als kanonisch festgelegt",
    ],
    [
      "Duplicate, Google chose different canonical than user",
      "Duplikat – Google hat eine andere Seite als der Nutzer als kanonisch bestimmt",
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
    expect(coverageLabel(english)).toBe(german);
  });

  it("matches both quote styles of the noindex state", () => {
    const german = "Durch ‚noindex'-Tag ausgeschlossen";
    expect(coverageLabel("Excluded by 'noindex' tag")).toBe(german);
    expect(coverageLabel("Excluded by ‘noindex’ tag")).toBe(german);
  });

  it("falls back to the raw string, and to unknown for none", () => {
    expect(coverageLabel("Something new from Google")).toBe(
      "Something new from Google",
    );
    expect(coverageLabel(null)).toBe("unbekannt");
  });
});

describe("richResultLabel", () => {
  it("words the known types and keeps others as sent", () => {
    expect(richResultLabel("Breadcrumbs")).toBe("Navigationspfade");
    expect(richResultLabel("Product snippets")).toBe("Produkt-Snippets");
    expect(richResultLabel("Merchant listings")).toBe("Händlereinträge");
    expect(richResultLabel("FAQ")).toBe("FAQ");
    expect(richResultLabel("Review snippets")).toBe("Rezensions-Snippets");
    expect(richResultLabel("Videos")).toBe("Videos");
  });
});
