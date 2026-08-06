import { beforeAll, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  performanceAnnotationKeywords,
  performanceAnnotationPages,
  performanceAnnotations,
} from "#server/db/schema.postgres";
import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  makeDaily,
  makeGscProperty,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

type Annotation = {
  id: string;
  date: string;
  note: string;
  keywords: string[];
  pages: string[];
  createdAt: string;
};

type Response = { dataStartDate: string | null; annotations: Annotation[] };

function normalize(response: Response) {
  return {
    dataStartDate: response.dataStartDate,
    annotations: [...response.annotations]
      .map((annotation) => ({ ...annotation, createdAt: "<created-date>" }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  };
}

/**
 * performanceAnnotations.cuid defaults to a random createId() when omitted,
 * which would make snapshot ids non-deterministic across runs — every
 * fixture below supplies an explicit cuid.
 */
async function insertAnnotation(input: {
  cuid: string;
  projectId: number;
  userId: string;
  date: string;
  note: string;
  keywords?: string[];
  pages?: string[];
}) {
  const [row] = await db
    .insert(performanceAnnotations)
    .values({
      cuid: input.cuid,
      projectId: input.projectId,
      userId: input.userId,
      date: input.date,
      note: input.note,
    })
    .returning({ id: performanceAnnotations.id });

  const annotationId = row!.id;

  if (input.keywords?.length) {
    await db
      .insert(performanceAnnotationKeywords)
      .values(input.keywords.map((keyword) => ({ annotationId, keyword })));
  }
  if (input.pages?.length) {
    await db
      .insert(performanceAnnotationPages)
      .values(input.pages.map((page) => ({ annotationId, page })));
  }

  return annotationId;
}

describeIntegration(
  "GET /api/projects/[cuid]/annotations characterization",
  () => {
    let handler: typeof import("#server/api/projects/[cuid]/annotations.get").default;

    beforeAll(async () => {
      handler = (await import("#server/api/projects/[cuid]/annotations.get"))
        .default;
    });

    it("matches the committed response contract, scoped to the owner's project", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "annget-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "annget-project",
        });
        const property = await makeGscProperty({
          projectId: project.id,
          userId: owner.id,
        });
        await makeDaily({ propertyId: property.id, date: "2026-06-01" });
        await makeDaily({ propertyId: property.id, date: "2026-06-05" });

        // Both link tables populated on the same annotation.
        await insertAnnotation({
          cuid: "annget-a",
          projectId: project.id,
          userId: owner.id,
          date: "2026-07-01",
          note: "Launched shoes campaign",
          keywords: ["shoes"],
          pages: ["/shoes-page"],
        });
        await insertAnnotation({
          cuid: "annget-b",
          projectId: project.id,
          userId: owner.id,
          date: "2026-07-10",
          note: "Boots restock",
          keywords: ["boots"],
        });
        await insertAnnotation({
          cuid: "annget-c",
          projectId: project.id,
          userId: owner.id,
          date: "2026-06-15",
          note: "Coats page refresh",
          pages: ["/coats-page"],
        });

        // A different project's annotation must never leak into this response.
        const otherProject = await makeProject({
          userId: owner.id,
          cuid: "annget-other-project",
        });
        await insertAnnotation({
          cuid: "annget-intruder",
          projectId: otherProject.id,
          userId: owner.id,
          date: "2026-07-01",
          note: "Should never appear",
        });

        await mockSession(owner.id);
        const result = await callEndpoint<Response>(handler, {
          params: { cuid: "annget-project" },
        });

        expect(normalize(result)).toMatchSnapshot();
        // Recomputed by hand: MIN(2026-06-01, 2026-06-05) = 2026-06-01.
        expect(result.dataStartDate).toBe("2026-06-01");
        expect(result.annotations).toHaveLength(3);
      });
    });

    it("applies the startDate/endDate boundary inclusively", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "annget-range-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "annget-range-project",
        });

        await insertAnnotation({
          cuid: "annget-range-before",
          projectId: project.id,
          userId: owner.id,
          date: "2026-06-30",
          note: "Just before the window",
        });
        await insertAnnotation({
          cuid: "annget-range-in",
          projectId: project.id,
          userId: owner.id,
          date: "2026-07-01",
          note: "On the boundary",
        });
        await insertAnnotation({
          cuid: "annget-range-after",
          projectId: project.id,
          userId: owner.id,
          date: "2026-07-02",
          note: "Just after the window",
        });

        await mockSession(owner.id);
        const result = await callEndpoint<Response>(handler, {
          params: { cuid: "annget-range-project" },
          query: { startDate: "2026-07-01", endDate: "2026-07-01" },
        });

        expect(result.annotations.map((a) => a.id)).toEqual([
          "annget-range-in",
        ]);
        expect(normalize(result)).toMatchSnapshot();
      });
    });

    it("intersects keyword and page filters instead of unioning them", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "annget-filter-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "annget-filter-project",
        });

        await insertAnnotation({
          cuid: "annget-filter-both",
          projectId: project.id,
          userId: owner.id,
          date: "2026-07-01",
          note: "Has both links",
          keywords: ["shoes"],
          pages: ["/shoes-page"],
        });
        await insertAnnotation({
          cuid: "annget-filter-keyword-only",
          projectId: project.id,
          userId: owner.id,
          date: "2026-07-02",
          note: "Keyword only",
          keywords: ["shoes"],
        });

        await mockSession(owner.id);

        const keywordOnly = await callEndpoint<Response>(handler, {
          params: { cuid: "annget-filter-project" },
          query: { keyword: "shoes" },
        });
        expect(keywordOnly.annotations.map((a) => a.id).sort()).toEqual([
          "annget-filter-both",
          "annget-filter-keyword-only",
        ]);

        const keywordAndPage = await callEndpoint<Response>(handler, {
          params: { cuid: "annget-filter-project" },
          query: { keyword: "shoes", page: "/shoes-page" },
        });
        expect(keywordAndPage.annotations.map((a) => a.id)).toEqual([
          "annget-filter-both",
        ]);

        const pageWithNoMatchingKeyword = await callEndpoint<Response>(
          handler,
          {
            params: { cuid: "annget-filter-project" },
            query: { keyword: "shoes", page: "/does-not-exist" },
          },
        );
        expect(pageWithNoMatchingKeyword.annotations).toEqual([]);

        expect(
          normalize({
            dataStartDate: null,
            annotations: keywordAndPage.annotations,
          }),
        ).toMatchSnapshot();
      });
    });

    it("refuses a project owned by someone else with 404", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "annget-404-owner" });
        const intruder = await makeUser({ id: "annget-404-intruder" });
        await makeProject({ userId: owner.id, cuid: "annget-404-project" });

        await mockSession(intruder.id);
        await expect(
          callEndpoint(handler, { params: { cuid: "annget-404-project" } }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });
  },
);
