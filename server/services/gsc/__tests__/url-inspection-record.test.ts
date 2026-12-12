import { describe, expect, it } from "vitest";

import type { PageInspectionEventRow } from "#server/repositories/page-inspection-event.repo";

import { toUrlInspectionRecord } from "../url-inspection-record";

const row = (
  extra: Partial<PageInspectionEventRow> = {},
): PageInspectionEventRow => ({
  pageId: 1,
  projectId: 1,
  capturedAt: new Date("2026-12-01T10:00:00Z"),
  verdict: "PASS",
  coverageState: "Submitted and indexed",
  indexingState: null,
  robotsTxtState: null,
  pageFetchState: null,
  googleCanonical: null,
  userCanonical: null,
  lastCrawlTime: null,
  crawledAs: null,
  richResultsVerdict: null,
  richResultIssues: null,
  errorMessage: null,
  source: "user",
  requestedBy: "u1",
  referringSitemaps: null,
  referringUrls: null,
  mobileUsability: null,
  inspectionLink: null,
  changedFields: [],
  raw: null,
  ...extra,
});

const page = { cuid: "page-1", url: "https://example.com/a" };

describe("toUrlInspectionRecord", () => {
  it("shows no rich results when Google sent no such section", () => {
    expect(toUrlInspectionRecord(row(), page).richResults).toBeNull();
  });

  it("counts issues per type and severity", () => {
    const record = toUrlInspectionRecord(
      row({
        richResultsVerdict: "PARTIAL",
        richResultIssues: [
          { type: "FAQ", severity: "ERROR", message: "a" },
          { type: "FAQ", severity: "WARNING", message: "b" },
          { type: "Breadcrumbs", severity: "WARNING", message: "c" },
        ],
      }),
      page,
    );
    expect(record.richResults?.byType).toEqual([
      { type: "Breadcrumbs", errors: 0, warnings: 1 },
      { type: "FAQ", errors: 1, warnings: 1 },
    ]);
  });

  it("keeps only changed fields the diff knows, and tolerates a missing page", () => {
    const record = toUrlInspectionRecord(
      row({ changedFields: ["verdict", "something_old"], source: "weird" }),
      null,
      "https://example.com/gone",
    );
    expect(record).toMatchObject({
      pageId: null,
      url: "https://example.com/gone",
      source: "schedule",
      changedFields: ["verdict"],
      inspectedAt: "2026-12-01T10:00:00.000Z",
      referringSitemaps: [],
    });
  });
});
