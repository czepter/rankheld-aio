/* Counts of one read in the singular, in German and English, from the app's
   own locale files. */
import { describe, expect, it } from "vitest";

import { findingValueText } from "../../shared/utils/audit-finding-text";
import type { AuditRunDto } from "../../shared/types/audit";
import { englishT, germanT } from "../test/locale-t";
import { runNotice } from "./audit-model";
import { overviewAuditLine, runSentence } from "./audit-results";

const run = (values: Partial<AuditRunDto> = {}) =>
  ({
    cuid: "r1",
    status: "completed",
    stopReason: "finished",
    startUrl: "https://example.com/",
    createdAt: "2026-12-04T13:02:00.000Z",
    pagesCrawled: 1,
    urlsDropped: 0,
    frontierRemaining: 0,
    renderedPages: 0,
    isComplete: false,
    blockReason: null,
    errorMessage: null,
    summary: null,
    prunedAt: null,
    ...values,
  }) as AuditRunDto;

const compared = (totals: { new: number; fixed: number }) =>
  ({
    comparison: {
      previousStartedAt: "2026-12-01T13:02:00.000Z",
      previousPages: 1,
      previousBySeverity: { critical: 0, warning: 0, info: 0 },
      totals,
    },
  }) as unknown as AuditRunDto["summary"];

describe("the sentence of a run", () => {
  it.each([
    [germanT, "de", 1, "1 Seite ab https://example.com/."],
    [germanT, "de", 2, "2 Seiten ab https://example.com/."],
    [englishT, "en", 1, "1 page from https://example.com/."],
    [englishT, "en", 2, "2 pages from https://example.com/."],
  ] as const)("counts the pages", (t, locale, pagesCrawled, expected) => {
    expect(runSentence(t, run({ pagesCrawled }), locale)).toBe(expected);
  });

  it.each([
    [germanT, "de", 1, "1 Befund neu, 2 behoben."],
    [germanT, "de", 2, "2 Befunde neu, 2 behoben."],
    [englishT, "en", 1, "1 new finding, 2 fixed."],
    [englishT, "en", 2, "2 new findings, 2 fixed."],
  ] as const)("counts the new findings", (t, locale, count, expected) => {
    const ended = run({
      isComplete: true,
      summary: compared({ new: count, fixed: 2 }),
    });
    expect(runSentence(t, ended, locale)).toContain(expected);
  });
});

describe("the notice of a run", () => {
  const words = (
    t: typeof germanT,
    values: Partial<AuditRunDto>,
  ): [string, string] => {
    const notice = runNotice(run(values))!;
    return [
      t(notice.titleKey, notice.params, notice.plural),
      t(notice.textKey, notice.params, notice.plural),
    ];
  };

  it("speaks of one checked page of a cancelled run", () => {
    expect(words(germanT, { status: "cancelled" })).toEqual([
      "Nach 1 Seite beendet",
      "Die bis dahin geprüfte Seite bleibt sichtbar.",
    ]);
    expect(words(englishT, { status: "cancelled" })).toEqual([
      "Ended after 1 page",
      "The page checked until then stays visible.",
    ]);
    expect(words(englishT, { status: "cancelled", pagesCrawled: 3 })[1]).toBe(
      "The pages checked until then stay visible.",
    );
  });

  it("says how to get past the page limit", () => {
    const values = {
      stopReason: "page_limit" as const,
      frontierRemaining: 4,
    };
    expect(words(germanT, values)).toEqual([
      "1 Seite geprüft, 4 gefunden und nicht geprüft",
      "Das Seitenlimit des Laufs ist erreicht. Starte den Audit mit einem höheren Limit, um die übrigen Seiten zu prüfen.",
    ]);
    const english = words(englishT, values);
    expect(english[0]).toBe("1 page checked, 4 found and not checked");
    expect(english[1]).toMatch(
      /\. Run the audit with a higher limit to check the remaining pages\.$/,
    );
  });

  it("counts the rendered pages and the dropped addresses", () => {
    expect(
      words(germanT, {
        stopReason: "render_limit",
        pagesCrawled: 9,
        renderedPages: 1,
      })[0],
    ).toBe("Nach 1 Seite ohne JavaScript weitergeprüft");
    expect(words(germanT, { pagesCrawled: 9, urlsDropped: 1 })[0]).toBe(
      "1 Adresse nicht berücksichtigt",
    );
  });
});

describe("other counts of one", () => {
  it("words a single warning", () => {
    const done = run({
      summary: {
        findings: { bySeverity: { critical: 1, warning: 1, info: 0 } },
      } as unknown as AuditRunDto["summary"],
    });
    expect(overviewAuditLine(germanT, [done]).text).toMatch(/1 Warnung$/);
  });

  it.each([
    ["thin-content", { words: 1 }, "1 Wort", "1 word"],
    [
      "javascript-rendering-suspected",
      { words: 1, scripts: 1 },
      "1 Wort, 1 Skript",
      "1 word, 1 script",
    ],
    [
      "images-missing-alt",
      { missing: 1, total: 1 },
      "1 von 1 Bild ohne alt",
      "1 of 1 image without alt",
    ],
    [
      "target-headings",
      { headings: 1, missing: ["keyword"], keyword: "foto" },
      "Nicht in der Überschrift: Keyword „foto“",
      "Not in the heading: keyword “foto”",
    ],
  ])("words the value of %s", (checkId, value, german, english) => {
    expect(findingValueText(checkId, value, germanT)).toBe(german);
    expect(findingValueText(checkId, value, englishT)).toBe(english);
  });
});
