import { describe, expect, it } from "vitest";
import {
  buildPageStatusTimeline,
  normalizeHttpStatusFilter,
  pageMatchesHttpStatus,
} from "../project-page-status";
import { englishT, germanT } from "../../test/locale-t";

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
        detail: "Die Seite hat nicht rechtzeitig geantwortet.",
        hiddenCount: 0,
      }),
      expect.objectContaining({
        label: "Rendering-Fehler",
        detail: "Der Check ist fehlgeschlagen.",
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

  it("words a stored code in the reader's language", () => {
    const event = {
      checkedAt: "2026-06-16T04:00:00.000Z",
      statusCode: null,
      finalUrl: null,
      errorMessage: "PRIVATE_IP_DETECTED",
    };
    expect(buildPageStatusTimeline(germanT, [event])[0]!.detail).toBe(
      "Der Host zeigt auf eine private oder reservierte Adresse und wird nicht abgerufen.",
    );
    expect(buildPageStatusTimeline(englishT, [event])[0]!.detail).toBe(
      "The host points to a private or reserved address and is not fetched.",
    );
    expect(
      buildPageStatusTimeline(englishT, [
        { ...event, errorMessage: "REDIRECT_LOOP https://example.com/a" },
      ])[0]!.detail,
    ).toBe("The redirects go round in a circle.");
  });

  it("shows old stored text without the hosts and addresses in it", () => {
    const old = [
      "Resolved IP 10.0.0.5 is in a private or reserved range",
      "Hostname not found: db.internal",
      "DNS lookup failed for cache.svc.cluster.local: getaddrinfo EAI_AGAIN",
      "connect ECONNREFUSED 172.18.0.4:443",
      "something nobody expected at redis:6379",
    ];
    const timeline = buildPageStatusTimeline(
      germanT,
      old.map((errorMessage, index) => ({
        checkedAt: `2026-06-1${index}T04:00:00.000Z`,
        statusCode: null,
        finalUrl: null,
        errorMessage,
      })),
    );
    expect(timeline.map((entry) => entry.detail)).toEqual([
      "Der Host zeigt auf eine private oder reservierte Adresse und wird nicht abgerufen.",
      "Der Host wurde im DNS nicht gefunden.",
      "Die DNS-Abfrage ist fehlgeschlagen.",
      "Die Verbindung zur Seite ist fehlgeschlagen.",
      "Der Check ist fehlgeschlagen.",
    ]);
    const shown = JSON.stringify(timeline);
    for (const secret of [
      "10.0.0.5",
      "db.internal",
      "cluster.local",
      "172.18",
      "redis",
    ]) {
      expect(shown).not.toContain(secret);
    }
  });
});
