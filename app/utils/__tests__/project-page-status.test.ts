import { describe, expect, it } from "vitest";
import {
  buildPageStatusTimeline,
  normalizeHttpStatusFilter,
  pageMatchesHttpStatus,
} from "../project-page-status";
import { germanT } from "../../test/locale-t";

describe("project page http status filters", () => {
  it("accepts only known http status query values", () => {
    expect(normalizeHttpStatusFilter("2xx")).toBe("2xx");
    expect(normalizeHttpStatusFilter("unknown")).toBe("unknown");
    expect(normalizeHttpStatusFilter("200")).toBeNull();
    expect(normalizeHttpStatusFilter(["4xx"])).toBeNull();
    expect(normalizeHttpStatusFilter(undefined)).toBeNull();
  });

  it("matches pages by http status bucket", () => {
    expect(pageMatchesHttpStatus({ statusCode: 200 }, "2xx")).toBe(true);
    expect(pageMatchesHttpStatus({ statusCode: 301 }, "3xx")).toBe(true);
    expect(pageMatchesHttpStatus({ statusCode: 404 }, "4xx")).toBe(true);
    expect(pageMatchesHttpStatus({ statusCode: 503 }, "5xx")).toBe(true);
    expect(pageMatchesHttpStatus({ statusCode: null }, "unknown")).toBe(true);
    expect(pageMatchesHttpStatus({}, "unknown")).toBe(true);
    expect(pageMatchesHttpStatus({ statusCode: 404 }, "2xx")).toBe(false);
  });
});

describe("project page status timeline", () => {
  it("collapses repeated website statuses into one visible row", () => {
    const timeline = buildPageStatusTimeline(germanT, [
      {
        checkedAt: "2026-06-16T04:00:00.000Z",
        statusCode: 200,
        finalUrl: "https://example.com/page",
        errorMessage: null,
      },
      {
        checkedAt: "2026-06-15T04:00:00.000Z",
        statusCode: 200,
        finalUrl: "https://example.com/page",
        errorMessage: null,
      },
    ]);

    expect(timeline).toEqual([
      expect.objectContaining({
        checkedAt: "2026-06-16T04:00:00.000Z",
        label: "HTTP 200",
        kind: "website-status",
        count: 2,
        hiddenCount: 1,
        hiddenLabel: "1 gleicher Website-Check ausgeblendet",
      }),
    ]);
  });

  it("renders nullable browser errors as technical rendering errors", () => {
    const timeline = buildPageStatusTimeline(germanT, [
      {
        checkedAt: "2026-06-16T04:00:00.000Z",
        statusCode: null,
        finalUrl: null,
        errorMessage: "Browserless connection failed",
      },
      {
        checkedAt: "2026-06-15T04:00:00.000Z",
        statusCode: null,
        finalUrl: null,
        errorMessage: "Browserless connection failed",
      },
    ]);

    expect(timeline[0]).toMatchObject({
      label: "Rendering-Fehler",
      kind: "technical-error",
      count: 2,
      hiddenCount: 1,
      hiddenLabel: "1 gleicher Fehler ausgeblendet",
    });
  });

  it("keeps adjacent technical failures with different messages visible", () => {
    const timeline = buildPageStatusTimeline(germanT, [
      {
        checkedAt: "2026-06-16T04:00:00.000Z",
        statusCode: null,
        finalUrl: null,
        errorMessage: "Browserless request timed out",
      },
      {
        checkedAt: "2026-06-15T04:00:00.000Z",
        statusCode: null,
        finalUrl: null,
        errorMessage: "Browserless error: 500 Internal Server Error",
      },
    ]);

    expect(timeline).toHaveLength(2);
    expect(timeline).toEqual([
      expect.objectContaining({
        label: "Rendering-Fehler",
        detail: "Browserless request timed out",
        hiddenCount: 0,
      }),
      expect.objectContaining({
        label: "Rendering-Fehler",
        detail: "Browserless error: 500 Internal Server Error",
        hiddenCount: 0,
      }),
    ]);
  });

  it("keeps non-adjacent status changes visible", () => {
    const timeline = buildPageStatusTimeline(germanT, [
      {
        checkedAt: "2026-06-16T04:00:00.000Z",
        statusCode: 200,
        finalUrl: null,
        errorMessage: null,
      },
      {
        checkedAt: "2026-06-15T04:00:00.000Z",
        statusCode: null,
        finalUrl: null,
        errorMessage: "Browserless timeout",
      },
      {
        checkedAt: "2026-06-14T04:00:00.000Z",
        statusCode: 200,
        finalUrl: null,
        errorMessage: null,
      },
    ]);

    expect(timeline.map((entry) => entry.label)).toEqual([
      "HTTP 200",
      "Rendering-Fehler",
      "HTTP 200",
    ]);
  });

  it("keeps real 5xx website responses separate from crawler errors", () => {
    const timeline = buildPageStatusTimeline(germanT, [
      {
        checkedAt: "2026-06-16T04:00:00.000Z",
        statusCode: 502,
        finalUrl: "https://example.com/",
        errorMessage: null,
      },
      {
        checkedAt: "2026-06-15T04:00:00.000Z",
        statusCode: null,
        finalUrl: null,
        errorMessage: "fetch failed",
      },
    ]);

    expect(timeline.map((entry) => [entry.kind, entry.label])).toEqual([
      ["website-status", "HTTP 502"],
      ["technical-error", "Rendering-Fehler"],
    ]);
  });

  it("tracks visible rows and raw checks without exposing final urls", () => {
    const timeline = buildPageStatusTimeline(germanT, [
      {
        checkedAt: "2026-06-16T04:00:00.000Z",
        statusCode: 404,
        finalUrl: "https://example.com/404",
        errorMessage: null,
      },
    ]);

    expect(timeline).toHaveLength(1);
    expect(timeline[0]).not.toHaveProperty("finalUrl");
    expect(timeline[0]).toMatchObject({
      totalChecks: 1,
      visibleChanges: 1,
      hiddenLabel: null,
    });
  });
});
