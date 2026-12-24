import { afterEach, describe, expect, it, vi } from "vitest";

import { signalsOf } from "../../../shared/utils/__helpers__/page-comparison";
import {
  comparison,
  mountSection,
  page,
} from "../../test/page-comparison-details";

afterEach(() => vi.unstubAllGlobals());

describe("AppPageComparisonTrust", () => {
  it("draws the eight rows of the board for each page", async () => {
    const own = signalsOf({
      trust: { reviews: { count: 0, ratingValue: null } },
    });
    const rival = signalsOf({
      trust: {
        authorName: "Anna Muster",
        dateModified: "2026-11-03T08:00:00.000Z",
        reviews: { count: 47, ratingValue: 4.9 },
        structuredDataTypes: ["Person", "Review"],
        externalSources: 3,
      },
    });
    const { text } = await mountSection("PageComparisonTrust", {
      cmp: comparison([page(0, { signals: own }), page(1, { signals: rival })]),
    });
    for (const label of [
      "Vertrauenssignale",
      "Autor genannt",
      "Autorenseite verlinkt",
      "Datum",
      "Über-uns-Seite verlinkt",
      "Impressum und Kontakt verlinkt",
      "Bewertungen (strukturierte Daten)",
      "Strukturierte Daten",
      "Externe Quellen im Hauptinhalt",
    ]) {
      expect(text()).toContain(label);
    }
    expect(text()).toContain("Anna Muster");
    expect(text()).toContain("aktualisiert 03.11.2026");
    expect(text()).toContain("47 · Ø 4,9");
    expect(text()).toContain("Person, Review");
    expect(text()).toContain("keins");
    expect(text()).toContain("keine");
  });

  it("leaves a page that could not be read at dashes", async () => {
    const { text } = await mountSection("PageComparisonTrust", {
      cmp: comparison([
        page(0, { signals: signalsOf() }),
        page(1, { signals: null }),
      ]),
    });
    expect(text()).toMatch(/Autor genannt.*nein.*–/);
  });
});
