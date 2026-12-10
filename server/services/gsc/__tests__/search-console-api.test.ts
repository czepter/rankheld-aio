import { describe, expect, it } from "vitest";

import {
  classifySearchConsoleError,
  normalizeInspection,
  normalizeSitemaps,
} from "../search-console-api";

describe("normalizeInspection", () => {
  it("reads the index status and the rich results of a response", () => {
    const reading = normalizeInspection({
      inspectionResult: {
        indexStatusResult: {
          verdict: "PASS",
          coverageState: "Submitted and indexed",
          indexingState: "INDEXING_ALLOWED",
          robotsTxtState: "ALLOWED",
          pageFetchState: "SUCCESSFUL",
          googleCanonical: "https://example.com/a",
          userCanonical: "https://example.com/a",
          lastCrawlTime: "2026-11-20T04:00:00Z",
          crawledAs: "MOBILE",
        },
        richResultsResult: {
          verdict: "PARTIAL",
          detectedItems: [
            {
              richResultType: "Breadcrumbs",
              items: [
                {
                  issues: [
                    { issueMessage: "Missing field 'name'", severity: "ERROR" },
                    {
                      issueMessage: "Missing field 'item'",
                      severity: "WARNING",
                    },
                  ],
                },
                {
                  issues: [
                    { issueMessage: "Missing field 'name'", severity: "ERROR" },
                  ],
                },
              ],
            },
            {
              richResultType: "FAQ",
              items: [{ issues: [{ issueMessage: "Bad", severity: "ERROR" }] }],
            },
          ],
        },
      },
    });

    expect(reading).toMatchObject({
      verdict: "PASS",
      coverageState: "Submitted and indexed",
      googleCanonical: "https://example.com/a",
      crawledAs: "MOBILE",
      richResultsVerdict: "PARTIAL",
    });
    expect(reading.lastCrawlTime?.toISOString()).toBe(
      "2026-11-20T04:00:00.000Z",
    );
    // Deduplicated across items and sorted by type, severity, message.
    expect(reading.richResultIssues).toEqual([
      {
        type: "Breadcrumbs",
        severity: "ERROR",
        message: "Missing field 'name'",
      },
      {
        type: "Breadcrumbs",
        severity: "WARNING",
        message: "Missing field 'item'",
      },
      { type: "FAQ", severity: "ERROR", message: "Bad" },
    ]);
  });

  it("distinguishes no rich-results section (null) from no issues ([])", () => {
    expect(
      normalizeInspection({
        inspectionResult: { indexStatusResult: { verdict: "FAIL" } },
      }).richResultIssues,
    ).toBeNull();
    expect(
      normalizeInspection({
        inspectionResult: {
          richResultsResult: {
            verdict: "PASS",
            detectedItems: [{ richResultType: "FAQ", items: [{}] }],
          },
        },
      }).richResultIssues,
    ).toEqual([]);
  });

  it("survives an empty or odd body and bad dates", () => {
    expect(normalizeInspection(null).verdict).toBeNull();
    expect(
      normalizeInspection({
        inspectionResult: { indexStatusResult: { lastCrawlTime: "nope" } },
      }).lastCrawlTime,
    ).toBeNull();
  });
});

describe("normalizeSitemaps", () => {
  it("parses int64 strings and sums the submitted URLs", () => {
    const [sitemap] = normalizeSitemaps({
      sitemap: [
        {
          path: "https://example.com/sitemap.xml",
          lastSubmitted: "2026-11-01T10:00:00Z",
          lastDownloaded: "2026-11-28T03:00:00Z",
          isPending: false,
          isSitemapsIndex: true,
          warnings: "3",
          errors: "1",
          contents: [
            { type: "web", submitted: "120", indexed: "100" },
            { type: "image", submitted: "30" },
          ],
        },
      ],
    });

    expect(sitemap).toMatchObject({
      path: "https://example.com/sitemap.xml",
      isPending: false,
      isSitemapsIndex: true,
      warnings: 3,
      errors: 1,
      submittedUrls: 150,
    });
    expect(sitemap?.lastDownloaded?.toISOString()).toBe(
      "2026-11-28T03:00:00.000Z",
    );
  });

  it("treats missing counts as 0 and missing contents as unknown", () => {
    const list = normalizeSitemaps({
      sitemap: [{ path: "https://example.com/s.xml" }, { errors: "2" }],
    });
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      errors: 0,
      warnings: 0,
      submittedUrls: null,
      lastSubmitted: null,
    });
    expect(normalizeSitemaps({})).toEqual([]);
  });
});

describe("classifySearchConsoleError", () => {
  it("sorts failures into auth, quota and plain request errors", () => {
    expect(classifySearchConsoleError({ response: { status: 401 } }).code).toBe(
      "AUTH",
    );
    expect(
      classifySearchConsoleError({
        message: "invalid_grant",
        response: { status: 400, data: { error: "invalid_grant" } },
      }).code,
    ).toBe("AUTH");
    expect(classifySearchConsoleError({ response: { status: 429 } }).code).toBe(
      "QUOTA",
    );
    expect(
      classifySearchConsoleError({
        response: {
          status: 403,
          data: {
            error: { status: "RESOURCE_EXHAUSTED", message: "Quota exceeded" },
          },
        },
      }).code,
    ).toBe("QUOTA");
    expect(
      classifySearchConsoleError({
        response: {
          status: 403,
          data: { error: { errors: [{ reason: "rateLimitExceeded" }] } },
        },
      }).code,
    ).toBe("QUOTA");
    // A 403 that is not a quota: the account may not read the property.
    expect(
      classifySearchConsoleError({
        response: {
          status: 403,
          data: { error: { message: "You do not own this site" } },
        },
      }),
    ).toMatchObject({
      code: "PERMISSION",
      message: "You do not own this site",
    });
    expect(
      classifySearchConsoleError({
        response: {
          status: 403,
          data: {
            error: {
              message: "User does not have sufficient permission for site",
              errors: [{ reason: "forbidden" }],
            },
          },
        },
      }).code,
    ).toBe("PERMISSION");
    expect(
      classifySearchConsoleError({
        response: {
          status: 403,
          data: { error: { errors: [{ reason: "insufficientPermissions" }] } },
        },
      }).code,
    ).toBe("PERMISSION");
    expect(classifySearchConsoleError(new Error("boom")).code).toBe("REQUEST");
  });
});
