import { describe, expect, it } from "vitest";

import {
  rankingsLink,
  recommendationsLink,
  weeklyReportSettingsLink,
} from "#server/services/notifications/ranking-summary";
import { normalizeProjectPerformanceFilters } from "~/utils/project-performance-filters";

// RANKH-148: "Alle Rankings ansehen" opens the SERP overview with the reported
// week as its period, not with the default "Letzte 3 Monate".

const WEEK = { startDate: "2026-12-14", endDate: "2026-12-20" };
const TODAY = new Date("2026-12-22T07:00:00Z");

describe("rankingsLink", () => {
  const link = rankingsLink("https://aio.example.com/", "proj_1", WEEK, "de");

  it("names the reported week and the week before as comparison", () => {
    expect(link).toBe(
      "https://aio.example.com/project/proj_1/serp-tracking?startDate=2026-12-14&endDate=2026-12-20&compare=previous",
    );
  });

  it("is the period the page reads from its query", () => {
    const query = Object.fromEntries(new URL(link).searchParams);
    expect(normalizeProjectPerformanceFilters(query, TODAY)).toMatchObject({
      ...WEEK,
      compare: "previous",
    });
  });

  it("survives the login, which passes the full path on as `redirect`", () => {
    const { pathname, search } = new URL(link);
    const fullPath = `${pathname}${search}`;
    /* app/middleware/auth.ts: `?redirect=${encodeURIComponent(to.fullPath)}` */
    const login = new URL(
      `https://aio.example.com/login?redirect=${encodeURIComponent(fullPath)}`,
    );
    const redirect = login.searchParams.get("redirect")!;
    /* app/pages/login.vue accepts a same-origin path and goes there. */
    expect(redirect.startsWith("/") && !redirect.startsWith("//")).toBe(true);
    const back = new URL(redirect, "https://aio.example.com");
    expect(
      normalizeProjectPerformanceFilters(
        Object.fromEntries(back.searchParams),
        TODAY,
      ),
    ).toMatchObject({ ...WEEK, compare: "previous" });
  });
});

describe("rankingsLink in English (RANKH-149)", () => {
  const link = rankingsLink("https://aio.example.com", "proj_1", WEEK, "en");

  it("opens the English app with the same period", () => {
    expect(link).toBe(
      "https://aio.example.com/en/project/proj_1/serp-tracking?startDate=2026-12-14&endDate=2026-12-20&compare=previous",
    );
  });

  it("survives the login under /en with every parameter", () => {
    const { pathname, search } = new URL(link);
    const fullPath = `${pathname}${search}`;
    const login = new URL(
      `https://aio.example.com/en/login?redirect=${encodeURIComponent(fullPath)}`,
    );
    const redirect = login.searchParams.get("redirect")!;
    expect(redirect).toBe(fullPath);
    const back = new URL(redirect, "https://aio.example.com");
    expect(back.pathname).toBe("/en/project/proj_1/serp-tracking");
    expect(
      normalizeProjectPerformanceFilters(
        Object.fromEntries(back.searchParams),
        TODAY,
      ),
    ).toMatchObject({ ...WEEK, compare: "previous" });
  });
});

describe("recommendationsLink", () => {
  it("opens Maßnahmen in the mail's language", () => {
    expect(
      recommendationsLink("https://aio.example.com/", "proj_1", "de"),
    ).toBe("https://aio.example.com/project/proj_1/recommendations");
    expect(recommendationsLink("https://aio.example.com", "proj_1", "en")).toBe(
      "https://aio.example.com/en/project/proj_1/recommendations",
    );
  });
});

describe("weeklyReportSettingsLink", () => {
  it("opens the card on the project settings, in the mail's language", () => {
    expect(
      weeklyReportSettingsLink("https://aio.example.com/", "proj_1", "de"),
    ).toBe(
      "https://aio.example.com/project/proj_1/settings/project?section=weekly-report",
    );
    expect(
      weeklyReportSettingsLink("https://aio.example.com", "proj_1", "en"),
    ).toBe(
      "https://aio.example.com/en/project/proj_1/settings/project?section=weekly-report",
    );
  });
});
