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
import { isoDay } from "#server/emails/templates/ranking-parts";
import { runRankingSummaryForProject } from "#server/services/notifications/ranking-summary";
import {
  makeProject,
  makeSerpKeyword,
  makeSerpRanking,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

// RANKH-138: the mail that is actually sent speaks for complete days only.

const OWN = "meinshop.de";
/* Reported week 30 Nov – 6 Dec, the week before 23 – 29 Nov. */
const TODAY = "2026-12-10";
const PRIOR_DAY = "2026-11-26";
const PRIOR_INCOMPLETE = "2026-11-28";
const DAY = "2026-12-03";
const INCOMPLETE = "2026-12-05";

/** Per date the own rank of each of the two keywords; null = not in the list. */
type Days = Record<string, [number | null, number | null]>;

const COMPLETE: Days = { [PRIOR_DAY]: [9, 15], [DAY]: [6, 8] };
/* Keyword 2 is missing from a list that ended at 20: unknown on both days. */
const INCOMPLETE_DAYS: Days = {
  [PRIOR_INCOMPLETE]: [1, null],
  [INCOMPLETE]: [2, null],
};

async function sendSummary(days: Days) {
  const owner = await makeUser();
  const project = await makeProject({
    userId: owner.id,
    cuid: "incomplete-day-project",
    name: "Mein Shop",
    rootUrl: `https://${OWN}/`,
  });

  const units = [];
  for (const keyword of ["laufschuhe", "wanderschuhe"]) {
    const unit = await makeSerpKeyword({
      keyword,
      normalizedKeyword: keyword,
      fetchFrequency: "high",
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
    const short = date === PRIOR_INCOMPLETE || date === INCOMPLETE;
    const length = short ? 20 : 50;
    for (const [index, unit] of units.entries()) {
      await makeSerpRanking({
        serpKeywordId: unit.id,
        date,
        items: Array.from({ length }, (_, i) => {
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
        status: short ? "partial" : "ok",
        depthRequested: 50,
        depthFetched: length,
        pagesRequested: 5,
        pagesOk: length / 10,
        startedAt: new Date(`${date}T03:00:00Z`),
        finishedAt: new Date(`${date}T03:01:00Z`),
      });
    }
  }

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
      ownerLocale: "en",
    },
    {
      today: TODAY,
      baseUrl: "https://aio.example.com",
      reserve: async () => true,
      release: async () => undefined,
    },
  );
  expect(result).toEqual({ status: "sent" });
  expect(sendMail).toHaveBeenCalledTimes(1);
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

/** MJML numbers some class names and ids randomly on each compile. */
const stable = (html: string) =>
  html.replace(/\b(mj-[a-z-]+-)[0-9a-f]{8,}\b/g, "$1x");

describeIntegration("weekly summary mail with incomplete days", () => {
  /* The lists of 20 are short when 50 results are measured; one that reaches
     30 counts as measured (RANKH-169). */
  beforeEach(() => vi.stubEnv("DATAFORSEO_SERP_DEPTH", "50"));
  afterEach(() => vi.unstubAllEnvs());

  it("sends the mail of the complete days, as of the last one", async () => {
    let expected!: Awaited<ReturnType<typeof sendSummary>>;
    await withCleanDb(async () => {
      expected = await sendSummary(COMPLETE);
    });
    await withCleanDb(async () => {
      const sent = await sendSummary({ ...COMPLETE, ...INCOMPLETE_DAYS });

      expect(sent.subject).toBe(expected.subject);
      expect(stable(sent.html)).toBe(stable(expected.html));

      expect(sent.text).toContain(`as of ${isoDay("en", DAY)}`);
      expect(sent.text).toContain("Visibility 12.5% +8.3 points");
      expect(sent.text).not.toContain(isoDay("en", INCOMPLETE));
      /* Average of 6 and 8, five better than that of 9 and 15. */
      expect(sent.text).toMatch(/Avg\. position 7\.0 5\.0 better/i);
      expect(sent.text).toMatch(/Keywords in top 10 2 \+1/i);
      /* Top rankings: keyword, change, position, volume (none stored). */
      expect(sent.text).toContain("wanderschuhe +7 8 —");
      expect(sent.text).toContain("laufschuhe +3 6 —");
      /* Gains: keyword, old and new place, volume (RANKH-148). */
      expect(sent.text).toContain("wanderschuhe 15 → 8 —");
      expect(sent.text).toContain("laufschuhe 9 → 6 —");
    });
  });

  it("shows no figure instead of 0 without a complete day in the week", async () => {
    await withCleanDb(async () => {
      const sent = await sendSummary({
        [PRIOR_DAY]: COMPLETE[PRIOR_DAY]!,
        ...INCOMPLETE_DAYS,
      });

      expect(sent.subject).toContain("no weekly comparison possible");
      expect(sent.text).not.toContain("as of");
      expect(sent.text).toMatch(/Visibility — —/i);
      expect(sent.text).toMatch(/Avg\. position — —/i);
      expect(sent.text).toMatch(/Keywords in top 10 — —/i);
      expect(sent.text).not.toContain("laufschuhe");
      expect(sent.text).not.toContain("Biggest");
    });
  });
});
