import { beforeAll, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  makeProject,
  makeSerpKeyword,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import type {
  AddCostEstimate,
  BulkCostEstimate,
  ProjectCostForecast,
} from "~~/shared/utils/serp-cost-estimate";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

// NOT RUN in the authoring session: needs Postgres (TEST_DATABASE_URL).
describeIntegration("/api/projects/[cuid]/serp-cost-estimate", () => {
  let post: typeof import("#server/api/projects/[cuid]/serp-cost-estimate.post").default;
  let get: typeof import("#server/api/projects/[cuid]/serp-cost-estimate.get").default;

  beforeAll(async () => {
    post = (await import("#server/api/projects/[cuid]/serp-cost-estimate.post"))
      .default;
    get = (await import("#server/api/projects/[cuid]/serp-cost-estimate.get"))
      .default;
  });

  it("does not charge a keyword the project already tracks, and charges a new one", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "ce-owner" });
      const project = await makeProject({ userId: owner.id, cuid: "ce-p1" });
      const unit = await makeSerpKeyword({
        keyword: "seo",
        normalizedKeyword: "seo",
      });
      await makeTrackedKeyword({
        projectId: project.id,
        serpKeywordId: unit.id,
        keyword: "seo",
        normalizedKeyword: "seo",
      });

      await mockSession(owner.id);
      const result = await callEndpoint<AddCostEstimate>(post, {
        method: "POST",
        params: { cuid: "ce-p1" },
        body: {
          action: "add",
          keywords: ["seo", "rank tracker"],
          locationCode: 2276,
          languageCode: "de",
          device: "desktop",
        },
      });

      expect(result.alreadyTracked).toBe(1);
      expect(result.newKeywords).toBe(1);
    });
  });

  it("answers 404 for a project the user does not own, on both routes", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "ce-owner-2" });
      const stranger = await makeUser({ id: "ce-stranger" });
      await makeProject({ userId: owner.id, cuid: "ce-p2" });

      await mockSession(stranger.id);
      await expect(
        callEndpoint(post, {
          method: "POST",
          params: { cuid: "ce-p2" },
          body: { action: "add", keywords: ["seo"] },
        }),
      ).rejects.toMatchObject({ statusCode: 404 });
      await expect(
        callEndpoint(get, { params: { cuid: "ce-p2" } }),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  it("ignores ids of another project in a bulk estimate", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "ce-owner-3" });
      const other = await makeUser({ id: "ce-other-3" });
      const mine = await makeProject({ userId: owner.id, cuid: "ce-p3" });
      const theirs = await makeProject({ userId: other.id, cuid: "ce-p3b" });
      const unit = await makeSerpKeyword({
        keyword: "seo",
        normalizedKeyword: "seo",
      });
      await makeTrackedKeyword({
        projectId: mine.id,
        serpKeywordId: unit.id,
        keyword: "seo",
        normalizedKeyword: "seo",
        cuid: "tk-mine",
      });
      await makeTrackedKeyword({
        projectId: theirs.id,
        serpKeywordId: unit.id,
        keyword: "seo",
        normalizedKeyword: "seo",
        cuid: "tk-theirs",
      });

      await mockSession(owner.id);
      const result = await callEndpoint<BulkCostEstimate>(post, {
        method: "POST",
        params: { cuid: "ce-p3" },
        body: { action: "bulk", ids: ["tk-mine", "tk-theirs"] },
      });

      expect(result.matched).toBe(1);
    });
  });

  it("prices every cadence of a paused keyword in a bulk estimate", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "ce-owner-6" });
      const project = await makeProject({ userId: owner.id, cuid: "ce-p6" });
      const unit = await makeSerpKeyword({
        keyword: "seo",
        normalizedKeyword: "seo",
      });
      await makeTrackedKeyword({
        projectId: project.id,
        serpKeywordId: unit.id,
        keyword: "seo",
        normalizedKeyword: "seo",
        cuid: "tk-paused",
        active: false,
        fetchFrequency: "low",
      });

      await mockSession(owner.id);
      const result = await callEndpoint<BulkCostEstimate>(post, {
        method: "POST",
        params: { cuid: "ce-p6" },
        body: { action: "bulk", ids: ["tk-paused"] },
      });

      expect(result.matched).toBe(1);
      expect(result.byFrequency.high.typicalUsd).toBe(0);
      expect(result.byFrequencyAll.high.typicalUsd).toBeGreaterThan(
        result.byFrequencyAll.medium.typicalUsd,
      );
      expect(result.byFrequencyAll.medium.typicalUsd).toBeGreaterThan(
        result.byFrequencyAll.low.typicalUsd,
      );
      expect(result.byFrequencyAll.low.typicalUsd).toBeGreaterThan(0);
    });
  });

  it("rejects more than 200 ids and more than 500 keywords with 400", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "ce-owner-4" });
      await makeProject({ userId: owner.id, cuid: "ce-p4" });

      await mockSession(owner.id);
      await expect(
        callEndpoint(post, {
          method: "POST",
          params: { cuid: "ce-p4" },
          body: {
            action: "bulk",
            ids: Array.from({ length: 201 }, (_, i) => `id-${i}`),
          },
        }),
      ).rejects.toMatchObject({ statusCode: 400 });
      await expect(
        callEndpoint(post, {
          method: "POST",
          params: { cuid: "ce-p4" },
          body: {
            action: "add",
            keywords: Array.from({ length: 501 }, (_, i) => `keyword ${i}`),
          },
        }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });
  });

  it("returns a monthly forecast for the project's active keywords", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "ce-owner-5" });
      const project = await makeProject({ userId: owner.id, cuid: "ce-p5" });
      const unit = await makeSerpKeyword({
        keyword: "seo",
        normalizedKeyword: "seo",
      });
      await makeTrackedKeyword({
        projectId: project.id,
        serpKeywordId: unit.id,
        keyword: "seo",
        normalizedKeyword: "seo",
        fetchFrequency: "medium",
      });

      await mockSession(owner.id);
      const result = await callEndpoint<ProjectCostForecast>(get, {
        params: { cuid: "ce-p5" },
      });

      expect(result.keywords).toBe(1);
      expect(result.volumeUsd).toBeCloseTo(0.06, 6);
    });
  });
});
