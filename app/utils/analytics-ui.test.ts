import { describe, expect, it } from "vitest";

import { germanT } from "../test/locale-t";
import {
  analyticsErrorText,
  analyticsKpis,
  backfillProgress,
  daysBetween,
  sessionPoints,
  type FigureSource,
} from "./analytics-ui";

const measured = { day: true, landingPage: true };
const unmeasured = { day: false, landingPage: false };

const source = (over: Partial<FigureSource> = {}): FigureSource => ({
  provider: "matomo",
  capabilities: {
    activeUsers: measured,
    engagedSessions: measured,
    keyEvents: measured,
    revenue: measured,
  },
  currency: "EUR",
  showRevenue: false,
  comparable: true,
  current: {
    sessions: 110,
    activeUsers: 90,
    engagementRate: 0.6,
    keyEvents: null,
    revenue: 0,
  },
  previous: {
    sessions: 100,
    activeUsers: 90,
    engagementRate: 0.586,
    keyEvents: null,
    revenue: 0,
  },
  ...over,
});

describe("analytics figures", () => {
  it("names the token sources' figures and reads unknown goals as —", () => {
    const kpis = analyticsKpis(germanT, source(), { revenue: true });

    expect(kpis.map((kpi) => [kpi.label, kpi.value, kpi.change])).toEqual([
      ["Besuche", "110", "+10,0 %"],
      ["Besucher", "90", "±0"],
      ["Ohne Absprung", "60", "+1,4 Punkte"],
      ["Conversions", "—", null],
    ]);
  });

  it("has no tile for a figure the source does not measure", () => {
    const kpis = analyticsKpis(
      germanT,
      source({
        provider: "umami",
        capabilities: {
          activeUsers: measured,
          engagedSessions: unmeasured,
          keyEvents: unmeasured,
          revenue: unmeasured,
        },
      }),
      { revenue: true },
    );

    expect(kpis.map((kpi) => kpi.key)).toEqual(["sessions", "activeUsers"]);
  });

  it("shows revenue only above zero and no change before the history", () => {
    const kpis = analyticsKpis(
      germanT,
      source({
        showRevenue: true,
        comparable: false,
        current: { ...source().current, revenue: 3280 },
      }),
      { revenue: true },
    );

    expect(kpis.at(-1)).toMatchObject({ label: "Umsatz", change: null });
    expect(kpis.at(-1)!.value).toContain("3.280");
    expect(kpis.every((kpi) => kpi.change === null)).toBe(true);
  });
});

describe("analytics errors", () => {
  const failure = (data: Record<string, unknown>) => ({ data: { data } });

  it.each([
    ["analytics_unreachable", "Unter dieser Adresse antwortet niemand."],
    ["analytics_quota_exceeded", "Analytics-Kontingent erreicht"],
    ["analytics_plan_required", "Business-Tarif"],
    ["analytics_version_unsupported", "ab Version 3.4"],
  ])("has its own words for %s", (code, words) => {
    expect(analyticsErrorText(germanT, "de", failure({ code }))).toContain(
      words,
    );
  });

  it("names the redirect target", () => {
    expect(
      analyticsErrorText(
        germanT,
        "de",
        failure({
          code: "analytics_base_url_redirects",
          targetHost: "stats.example.org",
        }),
      ),
    ).toContain("leitet auf stats.example.org weiter");
  });

  it("passes on the server's German text for the rest", () => {
    const messages = { de: "Zu viele Analytics-Anfragen", en: "Too many" };

    expect(
      analyticsErrorText(
        germanT,
        "de",
        failure({ code: "analytics_rate_limited", messages }),
      ),
    ).toBe(messages.de);
    expect(analyticsErrorText(germanT, "de", new Error("x"))).toContain(
      "Das hat nicht geklappt.",
    );
  });
});

describe("analytics days", () => {
  it("counts both ends", () => {
    expect(daysBetween("2025-10-10", "2026-12-10")).toBe(427);
  });

  it("says how many months a backfill has loaded", () => {
    const now = new Date("2026-07-15T12:00:00Z");

    expect(backfillProgress(null, 14, now)).toMatchObject({ loaded: 0 });
    expect(backfillProgress("2026-02-15", 14, now).loaded).toBe(9);
  });

  it("counts a missing stored day as 0 and an earlier one as unknown", () => {
    expect(
      sessionPoints(
        { startDate: "2026-01-01", endDate: "2026-01-03" },
        "2026-01-02",
        [{ date: "2026-01-02", sessions: 4 }],
      ).map((point) => point.value),
    ).toEqual([null, 4, 0]);
  });
});
