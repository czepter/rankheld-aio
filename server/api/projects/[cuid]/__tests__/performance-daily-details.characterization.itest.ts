// This test freezes server/api/projects/[cuid]/performance/daily-details.get.ts's
// current response contract exactly as it behaves today, bugs included. A
// later move of this endpoint's queries onto the service layer must
// reproduce these snapshots byte-for-byte.
//
// Unlike the other four endpoints in this batch, this one does not derive
// any window from `new Date()` — the "baseline" window is entirely a
// function of the `date` query param (baselineStartDate/EndDate = date-7 /
// date-1) — so no fake-timer pinning is needed here.

import { beforeAll, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  makeDaily,
  makeDailyCountry,
  makeDailyQueryCountry,
  makeDailyQueryPage,
  makeGscProperty,
  makeProject,
  makeUnassignedKeywordDaily,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

// baselineStartDate = date - 7 = 2026-07-03, baselineEndDate = date - 1 =
// 2026-07-09.
const SELECTED_DATE = "2026-07-10";

describeIntegration(
  "GET /api/projects/:cuid/performance/daily-details characterization",
  () => {
    let handler: typeof import("#server/api/projects/[cuid]/performance/daily-details.get").default;

    beforeAll(async () => {
      handler = (
        await import(
          "#server/api/projects/[cuid]/performance/daily-details.get"
        )
      ).default;
    });

    it("matches the committed response contract", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "daily-details-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-daily-details",
          rootUrl: "https://daily-details.example.com",
        });
        const property = await makeGscProperty({
          projectId: project.id,
          userId: owner.id,
          propertyUrl: "sc-domain:daily-details.example.com",
        });

        // Selected-date totals.
        await makeDaily({
          propertyId: property.id,
          date: SELECTED_DATE,
          clicks: 20,
          impressions: 300,
          ctr: 0.0667,
          position: 4,
        });
        // Baseline window (2026-07-03..2026-07-09): two days present, so the
        // "delta7d" average divides by 2, not by 7.
        await makeDaily({
          propertyId: property.id,
          date: "2026-07-04",
          clicks: 10,
          impressions: 150,
          ctr: 0.0667,
          position: 6,
        });
        await makeDaily({
          propertyId: property.id,
          date: "2026-07-06",
          clicks: 14,
          impressions: 180,
          ctr: 0.0778,
          position: 5,
        });
        // Boundary: one day before the baseline window, one day after the
        // selected date — neither should affect any total below.
        await makeDaily({
          propertyId: property.id,
          date: "2026-07-02",
          clicks: 999,
          impressions: 9999,
          ctr: 0.5,
          position: 1,
        });
        await makeDaily({
          propertyId: property.id,
          date: "2026-07-11",
          clicks: 999,
          impressions: 9999,
          ctr: 0.5,
          position: 1,
        });

        // Drivers on the selected date: two distinct query/page pairs.
        await makeDailyQueryPage({
          propertyId: property.id,
          date: SELECTED_DATE,
          query: "alpha keyword",
          pageUrl: "https://daily-details.example.com/alpha",
          clicks: 8,
          impressions: 100,
          ctr: 0.08,
          position: 2,
        });
        await makeDailyQueryPage({
          propertyId: property.id,
          date: SELECTED_DATE,
          query: "beta keyword",
          pageUrl: "https://daily-details.example.com/beta",
          clicks: 5,
          impressions: 80,
          ctr: 0.0625,
          position: 6,
        });
        // Baseline driver rows for "alpha keyword" only — "beta keyword" has
        // no baseline history at all (its delta is computed against zero).
        await makeDailyQueryPage({
          propertyId: property.id,
          date: "2026-07-04",
          query: "alpha keyword",
          pageUrl: "https://daily-details.example.com/alpha",
          clicks: 3,
          impressions: 50,
          ctr: 0.06,
          position: 10,
        });
        await makeDailyQueryPage({
          propertyId: property.id,
          date: "2026-07-06",
          query: "alpha keyword",
          pageUrl: "https://daily-details.example.com/alpha",
          clicks: 4,
          impressions: 45,
          ctr: 0.0889,
          position: 9,
        });

        // Unassigned-keyword totals, same selected/baseline split.
        await makeUnassignedKeywordDaily({
          projectId: project.id,
          propertyId: property.id,
          date: SELECTED_DATE,
          clicks: 6,
          impressions: 70,
        });
        await makeUnassignedKeywordDaily({
          projectId: project.id,
          propertyId: property.id,
          date: "2026-07-04",
          clicks: 2,
          impressions: 20,
        });
        await makeUnassignedKeywordDaily({
          projectId: project.id,
          propertyId: property.id,
          date: "2026-07-06",
          clicks: 3,
          impressions: 25,
        });

        await mockSession(owner.id);
        const result = await callEndpoint<Record<string, unknown>>(handler, {
          params: { cuid: project.cuid },
          query: { date: SELECTED_DATE },
        });

        expect(result).toMatchSnapshot();
      });
    });

    it("matches the committed response contract for a non-default country filter", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "daily-details-owner-country" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-daily-details-country",
          rootUrl: "https://daily-details-country.example.com",
        });
        const property = await makeGscProperty({
          projectId: project.id,
          userId: owner.id,
          propertyUrl: "sc-domain:daily-details-country.example.com",
        });

        await makeDailyCountry({
          propertyId: property.id,
          date: SELECTED_DATE,
          country: "deu",
          clicks: 6,
          impressions: 100,
          ctr: 0.06,
          position: 4,
        });
        await makeDailyCountry({
          propertyId: property.id,
          date: SELECTED_DATE,
          country: "usa",
          clicks: 500,
          impressions: 5000,
          ctr: 0.1,
          position: 1,
        });
        await makeDailyQueryCountry({
          propertyId: property.id,
          date: SELECTED_DATE,
          query: "alpha keyword",
          country: "deu",
          clicks: 6,
          impressions: 100,
          ctr: 0.06,
          position: 4,
        });

        await mockSession(owner.id);
        const result = await callEndpoint<Record<string, unknown>>(handler, {
          params: { cuid: project.cuid },
          query: { date: SELECTED_DATE, country: "deu" },
        });

        expect(result).toMatchSnapshot();
      });
    });

    it("throws a 400 when the date query param is missing or invalid", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "daily-details-owner-baddate" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-daily-details-baddate",
        });

        await mockSession(owner.id);

        await expect(
          callEndpoint(handler, {
            params: { cuid: project.cuid },
            query: { date: "not-a-date" },
          }),
        ).rejects.toMatchObject({
          statusCode: 400,
          statusMessage: "A valid date query parameter is required.",
        });
      });
    });

    it("returns 404 for a project owned by a different user", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "daily-details-owner-2" });
        const other = await makeUser({ id: "daily-details-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-daily-details-guarded",
        });

        // Non-vacuous: removing the `eq(projects.userId, session.user.id)`
        // clause would let this resolve instead of throwing.
        await mockSession(other.id);

        await expect(
          callEndpoint(handler, {
            params: { cuid: project.cuid },
            query: { date: SELECTED_DATE },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });
  },
);
