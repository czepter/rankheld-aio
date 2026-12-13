import { expect, it } from "vitest";

import * as projectRepo from "#server/repositories/project.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { estimateAddKeywords } from "#server/services/serp/cost-estimate";
import { createTrackedKeywords } from "#server/services/serp/keyword-units";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const trackingContext = async (projectId: number) => {
  const context = await projectRepo.findTrackingContextById(projectId);
  return {
    defaultSerpLocationCode: context!.defaultSerpLocationCode,
    defaultSerpLanguageCode: context!.defaultSerpLanguageCode,
  };
};

/** The project as the estimate takes it: owner and default market included. */
const owned = async (project: { id: number }, userId: string) => ({
  ...project,
  userId,
  ...(await trackingContext(project.id)),
});

const active = async (projectId: number) =>
  (await trackedKeywordRepo.listByProject(projectId)).filter(
    (row) => row.active,
  );

describeIntegration("Adding keywords that are already tracked", () => {
  it("adds nothing and charges nothing for a keyword tracked on the same device", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "dedupe-same" });
      const project = await makeProject({ userId: owner.id });

      expect(
        (await createTrackedKeywords(project.id, ["Foto Jena"])).created,
      ).toBe(1);

      const again = await createTrackedKeywords(project.id, ["Foto Jena"]);
      expect(again.created).toBe(0);
      expect(await active(project.id)).toHaveLength(1);

      const estimate = await estimateAddKeywords(
        await owned(project, owner.id),
        {
          keywords: ["Foto Jena"],
        },
      );
      expect(estimate.newKeywords).toBe(0);
      expect(estimate.alreadyTracked).toBe(1);
    });
  });

  it("matches the keyword by case and whitespace", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "dedupe-case" });
      const project = await makeProject({ userId: owner.id });
      await createTrackedKeywords(project.id, ["foto jena"]);

      const again = await createTrackedKeywords(project.id, ["  FOTO   Jena "]);
      expect(again.created).toBe(0);
      expect(await active(project.id)).toHaveLength(1);

      const estimate = await estimateAddKeywords(
        await owned(project, owner.id),
        {
          keywords: ["  FOTO   Jena ", "foto jena preise"],
        },
      );
      expect(estimate.newKeywords).toBe(1);
      expect(estimate.alreadyTracked).toBe(1);
    });
  });

  it("still adds the same keyword for the device it is not tracked on", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "dedupe-device" });
      const project = await makeProject({ userId: owner.id });
      await createTrackedKeywords(project.id, ["foto jena"], {
        device: "desktop",
      });

      const mobile = await estimateAddKeywords(await owned(project, owner.id), {
        keywords: ["foto jena"],
        device: "mobile",
      });
      expect(mobile.newKeywords).toBe(1);
      expect(mobile.alreadyTracked).toBe(0);

      const added = await createTrackedKeywords(project.id, ["foto jena"], {
        device: "mobile",
      });
      expect(added.created).toBe(1);
      expect(await active(project.id)).toHaveLength(2);

      const desktop = await estimateAddKeywords(
        await owned(project, owner.id),
        {
          keywords: ["foto jena"],
          device: "desktop",
        },
      );
      expect(desktop.newKeywords).toBe(0);
    });
  });
});
