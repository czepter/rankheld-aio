import { expect, it } from "vitest";

import * as annotationRepo from "#server/repositories/annotation.repo";
import * as gscDailyRepo from "#server/repositories/gsc-daily.repo";
import * as serpOwnPositionRepo from "#server/repositories/serp-own-position.repo";
import {
  makeAnnotation,
  makeDaily,
  makeGscProperty,
  makeProject,
  makeSerpKeyword,
  makeSerpRanking,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

describeIntegration("milestone queries", () => {
  it("lists the days of the project's finished measures, whoever made them, oldest first", () =>
    withCleanDb(async () => {
      const user = await makeUser();
      const other = await makeUser();
      const project = await makeProject({ userId: user.id });
      const elsewhere = await makeProject({ userId: other.id });
      const make = (
        projectId: number,
        userId: string,
        date: string,
        status: string,
        kind = "measure",
      ) => makeAnnotation({ projectId, userId, date, kind, status });
      await make(project.id, user.id, "2026-07-12", "done");
      await make(project.id, user.id, "2026-07-10", "done");
      await make(project.id, user.id, "2026-07-11", "in_progress");
      await make(project.id, user.id, "2026-07-09", "done", "note");
      await make(project.id, other.id, "2026-07-08", "done");
      await make(elsewhere.id, other.id, "2026-07-07", "done");

      expect(
        await annotationRepo.listDoneMeasureDaysByProject(project.id),
      ).toEqual(["2026-07-08", "2026-07-10", "2026-07-12"]);
    }));

  it("finds the oldest stored ranking of the units, or none", () =>
    withCleanDb(async () => {
      const unit = await makeSerpKeyword({
        keyword: "a",
        normalizedKeyword: "a",
      });
      const bare = await makeSerpKeyword({
        keyword: "b",
        normalizedKeyword: "b",
      });
      for (const date of ["2026-06-05", "2026-06-02", "2026-06-09"]) {
        await makeSerpRanking({ serpKeywordId: unit.id, date, items: [] });
      }

      expect(await serpOwnPositionRepo.firstRankingDate([unit.id])).toBe(
        "2026-06-02",
      );
      expect(await serpOwnPositionRepo.firstRankingDate([bare.id])).toBeNull();
      expect(await serpOwnPositionRepo.firstRankingDate([])).toBeNull();
    }));

  it("finds the newest stored ranking of the units, or none", () =>
    withCleanDb(async () => {
      const unit = await makeSerpKeyword({
        keyword: "a",
        normalizedKeyword: "a",
      });
      const bare = await makeSerpKeyword({
        keyword: "b",
        normalizedKeyword: "b",
      });
      for (const date of ["2026-06-05", "2026-06-02", "2026-06-09"]) {
        await makeSerpRanking({ serpKeywordId: unit.id, date, items: [] });
      }

      expect(await serpOwnPositionRepo.latestRankingDate([unit.id])).toBe(
        "2026-06-09",
      );
      expect(await serpOwnPositionRepo.latestRankingDate([bare.id])).toBeNull();
      expect(await serpOwnPositionRepo.latestRankingDate([])).toBeNull();
    }));

  it("finds the newest stored Search Console day of the properties, or none", () =>
    withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
      });
      const other = await makeProject({ userId: user.id });
      const bare = await makeGscProperty({
        projectId: other.id,
        userId: user.id,
      });
      for (const date of ["2026-06-05", "2026-06-09", "2026-06-02"]) {
        await makeDaily({ propertyId: property.id, date });
      }

      expect(await gscDailyRepo.latestDateByPropertyIds([property.id])).toBe(
        "2026-06-09",
      );
      expect(await gscDailyRepo.latestDateByPropertyIds([bare.id])).toBeNull();
      expect(await gscDailyRepo.latestDateByPropertyIds([])).toBeNull();
    }));
});
