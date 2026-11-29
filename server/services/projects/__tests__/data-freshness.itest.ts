import { expect, it } from "vitest";

import { ServiceError } from "#server/services/errors";
import { getProjectDataFreshness } from "#server/services/projects/data-freshness";
import {
  makeDaily,
  makeGscProperty,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const NOW = new Date("2026-07-15T12:00:00.000Z");

describeIntegration("getProjectDataFreshness", () => {
  it("returns the newest GSC day inside the 30 day bound", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const first = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
        propertyUrl: "sc-domain:example.com",
      });
      const second = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
        propertyUrl: "https://example.com/",
      });

      await makeDaily({ propertyId: first.id, date: "2026-07-10" });
      await makeDaily({ propertyId: second.id, date: "2026-07-12" });
      // Outside the bound on both sides: after today and older than 30 days.
      await makeDaily({ propertyId: first.id, date: "2026-07-16" });
      await makeDaily({ propertyId: first.id, date: "2026-05-01" });

      await expect(
        getProjectDataFreshness(user.id, project.cuid, NOW),
      ).resolves.toEqual({ gscDataThrough: "2026-07-12" });
    });
  });

  it("treats data older than the bound as no data", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
      });
      await makeDaily({ propertyId: property.id, date: "2026-06-14" });

      await expect(
        getProjectDataFreshness(user.id, project.cuid, NOW),
      ).resolves.toEqual({ gscDataThrough: null });
    });
  });

  it("returns null for a project without a GSC property", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });

      await expect(
        getProjectDataFreshness(user.id, project.cuid, NOW),
      ).resolves.toEqual({ gscDataThrough: null });
    });
  });

  it("answers 404 for another user's project", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const stranger = await makeUser();
      const project = await makeProject({ userId: owner.id });

      const failure = getProjectDataFreshness(stranger.id, project.cuid, NOW);
      await expect(failure).rejects.toBeInstanceOf(ServiceError);
      await expect(
        getProjectDataFreshness(stranger.id, project.cuid, NOW),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });
});
