import { describe, expect, it } from "vitest";

import de from "../../../i18n/locales/de";
import en from "../../../i18n/locales/en";
import { auditIssuesTable, auditPagesTable } from "../../exports/audit";
import { findingValueText } from "../audit-finding-text";
import { translator } from "../messages";
import {
  exportFileName,
  serializeCsv,
  serializeTsv,
  type ExportColumn,
} from "../table-export";

type Row = { text: string | null; number: number | null; at: Date | null };

const columns: ExportColumn<Row>[] = [
  { key: "text", headerKey: "Text", type: "text", value: (row) => row.text },
  {
    key: "number",
    headerKey: "Zahl",
    type: "decimal",
    value: (row) => row.number,
  },
  { key: "at", headerKey: "Am", type: "date", value: (row) => row.at },
];
const header = (key: string) => key;

const csv = (row: Partial<Row>) =>
  serializeCsv(
    columns,
    [{ text: null, number: null, at: null, ...row }],
    header,
  ).split("\r\n")[1];

describe("serializeCsv", () => {
  it("starts with a byte order mark and ends lines with CRLF", () => {
    expect(serializeCsv(columns, [], header)).toBe("﻿Text,Zahl,Am\r\n");
  });

  it("quotes what a comma, quote or line break would break", () => {
    expect(csv({ text: 'a,"b"\nc' })).toBe('"a,""b""\nc",,');
  });

  it("writes dot decimals, ISO dates and nothing for the missing", () => {
    expect(csv({ number: 1.5, at: new Date("2026-12-04T13:00:00Z") })).toBe(
      ",1.5,2026-12-04",
    );
    expect(csv({ number: 0 })).toBe(",0,");
  });

  it.each(["=1+1", "+1", "-1", "@a", "\tx"])(
    "disarms %j as a formula",
    (text) => {
      expect(csv({ text })).toBe(`'${text},,`);
    },
  );

  it("leaves a negative number a number", () => {
    expect(csv({ number: -3 })).toBe(",-3,");
  });
});

describe("serializeTsv", () => {
  it("has no mark, and no tab or line break inside a cell", () => {
    expect(
      serializeTsv(
        columns,
        [{ text: "a\tb\r\nc", number: 2, at: null }],
        header,
      ),
    ).toBe("Text\tZahl\tAm\na b c\t2\t");
  });
});

describe("exportFileName", () => {
  it("folds the project name", () => {
    expect(
      exportFileName(
        "Müller & Söhne",
        "audit-pages",
        "2026-12-04",
        null,
        "csv",
      ),
    ).toBe("mueller-soehne-audit-pages-2026-12-04.csv");
    expect(exportFileName("Café", "t", "2026-01-01", "2026-01-31", "tsv")).toBe(
      "cafe-t-2026-01-01-2026-01-31.tsv",
    );
  });
});

describe("the audit tables", () => {
  it.each([
    ["de", de],
    ["en", en],
  ])("have every heading in %s", (_, locale) => {
    const t = translator(locale);
    for (const table of [auditIssuesTable(t), auditPagesTable(t)]) {
      for (const column of table.columns) {
        expect(t(column.headerKey), column.headerKey).not.toBe(
          column.headerKey,
        );
      }
    }
  });
});

describe("findingValueText", () => {
  const t = translator(de);

  it.each([
    ["thin-content", { words: 148 }, "148 Wörter"],
    [
      "images-missing-alt",
      { missing: 2, total: 14 },
      "2 von 14 Bildern ohne alt",
    ],
    [
      "redirect-chain",
      {
        hops: [
          { url: "/a", status: 301 },
          { url: "/b", status: null },
        ],
      },
      "/a (301) → /b",
    ],
    [
      "title-too-long",
      { length: 61, title: "Hochzeitsfotograf" },
      "„Hochzeitsfotograf“ (61 Zeichen)",
    ],
    [
      "meta-description-too-short",
      { length: 12, description: "Babybauch" },
      "„Babybauch“ (12 Zeichen)",
    ],
    ["missing-title", {}, ""],
  ])("words %s", (checkId, value, expected) => {
    expect(findingValueText(checkId, value, t)).toBe(expected);
  });

  it.each([
    ["de", de],
    ["en", en],
  ])("leaves no key or placeholder unfilled in %s", (_, locale) => {
    const values: [string, Record<string, unknown>][] = [
      ["blocked-page", { status: 403, signal: "challenge" }],
      ["blocked-page", { status: 403, signal: "forbidden" }],
      ["server-error", { status: 500 }],
      [
        "broken-internal-link",
        { count: 1, targets: [{ url: "/x", status: 404, anchor: "X" }] },
      ],
      ["javascript-rendering-suspected", { words: 1, scripts: 2 }],
      ["crawl-rate-limited", { refused: 3, waitedMs: 1000 }],
      ["crawl-time-limit", { pages: 3, durationMs: 60000 }],
      ["crawl-credits-exhausted", { rendered: 3, cap: 3 }],
      ["crawl-page-limit", { maxPages: 50, remaining: 3 }],
      ["duplicate-title", { title: "A", size: 2 }],
      ["duplicate-meta-description", { description: "A", size: 2 }],
      ["duplicate-content", { size: 2, words: 10 }],
      ["multiple-h1", { count: 2, texts: ["a", "b"] }],
      ["canonical-conflict", { html: "/a", header: "/b" }],
      ["orphan-page", { source: "sitemap" }],
      ["orphan-page", { source: "start" }],
      ["orphan-page", { source: "link" }],
      ["orphan-page", { source: "redirect" }],
      ["title-too-long", { length: 70, title: "A" }],
      ["heading-order-skip", { from: 2, to: 4 }],
      ["slow-response", { ms: 1600 }],
      ["noindex-page", { directive: "noindex", source: "meta" }],
      ["noindex-page", { directive: "none", source: "header" }],
      ["canonicalized-page", { target: "/a" }],
      ["deep-page", { depth: 6 }],
    ];
    for (const [checkId, value] of values) {
      const line = findingValueText(checkId, value, translator(locale));
      expect(line, checkId).toBeTruthy();
      expect(line, checkId).not.toMatch(/audit\.|\{|undefined/);
    }
  });
});
