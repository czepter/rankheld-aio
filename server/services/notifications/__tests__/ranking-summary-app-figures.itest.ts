/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the module under test. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const sendMail = vi.hoisted(() =>
  vi.fn(async (_mail: { subject: string; html: string }) => ({})),
);
// Only the SMTP transport is replaced: template and MJML compile run for real.
vi.mock("nodemailer", () => ({
  default: { createTransport: () => ({ sendMail }) },
}));

import { db } from "#server/db";
import { serpMeasurements } from "#server/db/schema.postgres";
import { runRankingSummaryForProject } from "#server/services/notifications/ranking-summary";
import { projectDomain } from "#server/services/serp/constants";
import { buildCompetitorBoard } from "#server/services/serp/competitor-board";
import {
  getProjectSerpComparison,
  getProjectSerpLatestDayBreakdown,
  getProjectSerpTrend,
} from "#server/services/serp/trend";
import {
  makeKeywordSearchVolume,
  makeProject,
  makeSerpKeyword,
  makeSerpRanking,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { serpStrip, type Translate } from "~/utils/serp-section";
import de from "~~/i18n/locales/de";

// RANKH-148: Sichtbarkeit and Ø Position of the weekly mail are the figures
// the SERP overview shows for the same week with "previous" as comparison.

const OWN = "meinshop.de";
/* Reported week 30 Nov – 6 Dec, the week before 23 – 29 Nov. */
const TODAY = "2026-12-10";
const WEEK = { startDate: "2026-11-30", endDate: "2026-12-06" };

/** Per date the own rank of each keyword; null = not in the complete list. */
type Days = Record<string, (number | null)[]>;

const KEYWORDS = ["laufschuhe", "wanderschuhe", "trailschuhe"];

/*
 * Keywords fall out of the list on single days of both weeks, so the mean of
 * a week and its last day differ: "wanderschuhe" is gone on 3 Dec only,
 * "trailschuhe" on 26 Nov, 1 Dec and on the last day, 5 Dec.
 */
const PREVIOUS_WEEK: Days = {
  "2026-11-24": [5, 12, 20],
  "2026-11-26": [4, 14, null],
  "2026-11-28": [6, 10, 18],
};
const REPORTED_WEEK: Days = {
  "2026-12-01": [3, 9, null],
  "2026-12-03": [2, null, 7],
  "2026-12-05": [4, 11, null],
};

async function seed(days: Days) {
  const owner = await makeUser();
  const project = await makeProject({
    userId: owner.id,
    cuid: "app-figures-project",
    name: "Mein Shop",
    rootUrl: `https://${OWN}/`,
  });

  const units = [];
  for (const [index, keyword] of KEYWORDS.entries()) {
    const unit = await makeSerpKeyword({
      keyword,
      normalizedKeyword: keyword,
      fetchFrequency: "high",
    });
    /* Weighted by search volume, as the app's visibility is. */
    await makeKeywordSearchVolume({
      normalizedKeyword: keyword,
      searchVolume: [1000, 400, 90][index],
    });
    await makeTrackedKeyword({
      projectId: project.id,
      serpKeywordId: unit.id,
      keyword,
      normalizedKeyword: keyword,
    });
    units.push(unit);
  }

  for (const [date, ranks] of Object.entries(days)) {
    for (const [index, unit] of units.entries()) {
      await makeSerpRanking({
        serpKeywordId: unit.id,
        date,
        items: Array.from({ length: 50 }, (_, i) => {
          const domain = i + 1 === ranks[index] ? OWN : `other${i}.com`;
          return {
            rank: i + 1,
            url: `https://${domain}/`,
            domain,
            title: domain,
          };
        }),
      });
      await db.insert(serpMeasurements).values({
        serpKeywordId: unit.id,
        date,
        status: "ok",
        depthRequested: 50,
        depthFetched: 50,
        pagesRequested: 5,
        pagesOk: 5,
        startedAt: new Date(`${date}T03:00:00Z`),
        finishedAt: new Date(`${date}T03:01:00Z`),
      });
    }
  }
  return { owner, project };
}

async function sendSummary(seeded: Awaited<ReturnType<typeof seed>>) {
  const { owner, project } = seeded;
  sendMail.mockClear();
  const result = await runRankingSummaryForProject(
    {
      projectId: project.id,
      projectCuid: project.cuid,
      projectName: "Mein Shop",
      rootUrl: `https://${OWN}/`,
      ownerEmail: owner.email,
      mailsEnabled: true,
      weeklyReportEnabled: true,
      ownerName: owner.name,
      ownerLocale: "de",
    },
    {
      today: TODAY,
      baseUrl: "https://aio.example.com",
      reserve: async () => true,
      release: async () => undefined,
    },
  );
  expect(result).toEqual({ status: "sent" });
  const { subject, html } = sendMail.mock.calls[0]![0];
  return { subject, html, text: textOf(html) };
}

/** The visible text of the mail, one space between pieces. */
const textOf = (html: string) =>
  html
    .replace(/<(style|head)[\s\S]*?<\/\1>/g, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** The app's German messages, with its "singular | plural" choice. */
const translate: Translate = (key, named = {}, plural) => {
  const message = key
    .split(".")
    .reduce<unknown>(
      (node, part) => (node as Record<string, unknown> | undefined)?.[part],
      de,
    );
  if (typeof message !== "string") return key;
  const forms = message.split(" | ");
  const form =
    forms.length > 1 && plural !== undefined
      ? forms[plural === 1 ? 0 : 1]!
      : forms[0]!;
  return form.replace(/\{(\w+)\}/g, (_, name) => String(named[name] ?? ""));
};

/**
 * The SERP overview's first strip for the week: what `serp-trend.get` and
 * `competitors/board.get` return for it, through the page's own `serpStrip`.
 */
async function appStrip(projectId: number) {
  const domain = projectDomain(`https://${OWN}/`);
  const filters = { ...WEEK, compare: "previous" as const };
  const trend = getProjectSerpTrend(
    projectId,
    domain,
    WEEK.startDate,
    WEEK.endDate,
  );
  const [points, comparison, latestDay, board] = await Promise.all([
    trend,
    getProjectSerpComparison(projectId, domain, filters),
    getProjectSerpLatestDayBreakdown(
      projectId,
      domain,
      WEEK.startDate,
      WEEK.endDate,
      { trend },
    ),
    buildCompetitorBoard(projectId, `https://${OWN}/`, filters),
  ]);
  const tiles = serpStrip(translate, {
    trendState: "ready",
    trend: points,
    latestDay: latestDay.measuredOn ? latestDay : null,
    deltas: comparison.deltas,
    boardState: "ready",
    board,
  });
  const tile = (key: string) => tiles.find((entry) => entry.key === key)!;
  return {
    visibility: tile("visibility"),
    averagePosition: tile("averagePosition"),
    /* What the mail used to show: the means over the week. */
    weekMeans: comparison.summary,
  };
}

describeIntegration("weekly summary mail against the SERP overview", () => {
  beforeEach(() => vi.stubEnv("DATAFORSEO_SERP_DEPTH", "50"));
  afterEach(() => vi.unstubAllEnvs());

  it("shows the visibility and position of the last complete day, as the app does", async () => {
    await withCleanDb(async () => {
      const seeded = await seed({ ...PREVIOUS_WEEK, ...REPORTED_WEEK });
      const app = await appStrip(seeded.project.id);
      const sent = await sendSummary(seeded);

      /* The app compares 5 Dec with 28 Nov, which the mail names. */
      expect(sent.text).toContain("Stand 05.12.2026");
      expect(app.visibility.value).not.toBe("—");
      expect(app.visibility.change).not.toBeNull();
      expect(app.averagePosition.change).not.toBeNull();
      expect(sent.text).toContain(
        `Sichtbarkeit ${app.visibility.value} % ${app.visibility.change}`,
      );
      expect(sent.text).toContain(
        `Ø Position ${app.averagePosition.value} ${app.averagePosition.change}`,
      );
      /* The last day 4 and 11, the one before 6, 10 and 18. */
      expect(app.averagePosition.value).toBe("7,5");
      expect(app.averagePosition.change).toBe("3,8 besser");
      expect(app.visibility.change).toMatch(/ Punkte?$/);
      /* Not the mean over the week, which differs here. */
      expect(app.weekMeans.avgPosition).not.toBe(7.5);
      expect(sent.subject).toContain(`Sichtbarkeit ${app.visibility.change}`);
      /* "Alle Rankings ansehen" opens the app on the same week. */
      expect(sent.html).toContain(
        'href="https://aio.example.com/project/app-figures-project/serp-tracking?startDate=2026-11-30&amp;endDate=2026-12-06&amp;compare=previous"',
      );
    });
  });

  it("shows the value without a change when the week before has no complete day", async () => {
    await withCleanDb(async () => {
      const seeded = await seed(REPORTED_WEEK);
      const app = await appStrip(seeded.project.id);
      const sent = await sendSummary(seeded);

      expect(app.visibility.change).toBeNull();
      expect(app.averagePosition.change).toBeNull();
      expect(sent.text).toContain(`Sichtbarkeit ${app.visibility.value} % —`);
      expect(sent.text).toContain("Ø Position 7,5 —");
    });
  });
});
