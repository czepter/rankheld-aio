import { UnrecoverableError } from "bullmq";
import { expect, it, vi } from "vitest";

import { db } from "#server/db";
import { pageInspectionEvents } from "#server/db/schema.postgres";
import { SearchConsoleApiError } from "#server/services/gsc/search-console-api";
import {
  makeGscProperty,
  makePage,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

import { processGscSiteHealth } from "../gsc-site-health";

describeIntegration("processGscSiteHealth", () => {
  async function setup() {
    const user = await makeUser();
    const project = await makeProject({ userId: user.id });
    const property = await makeGscProperty({
      projectId: project.id,
      userId: user.id,
    });
    await makePage({
      projectId: project.id,
      url: "https://example.com/a",
      statusCode: 200,
    });
    return { project, property };
  }

  const client = (error?: SearchConsoleApiError) => ({
    listSitemaps: vi.fn(async () => []),
    inspectUrl: vi.fn(async () => {
      if (error) throw error;
      return {
        verdict: "PASS",
        coverageState: "Submitted and indexed",
        indexingState: null,
        robotsTxtState: null,
        pageFetchState: null,
        googleCanonical: null,
        userCanonical: null,
        lastCrawlTime: null,
        crawledAs: null,
        richResultsVerdict: null,
        richResultIssues: null,
      };
    }),
  });

  it("returns the run summary and writes the inspection", async () => {
    await withCleanDb(async () => {
      const { project, property } = await setup();
      const notifyAuthExpired = vi.fn();
      const result = await processGscSiteHealth(
        {
          data: { projectGscPropertyId: property.id, projectId: project.id },
        },
        {
          createClient: async () => client(),
          sleep: async () => undefined,
          takeToken: async () => ({ ok: true as const }),
          drainQuota: async () => undefined,
          notifyAuthExpired,
        },
      );
      expect(result).toMatchObject({ status: "done", inspected: 1 });
      expect(notifyAuthExpired).not.toHaveBeenCalled();
      expect(await db.select().from(pageInspectionEvents)).toHaveLength(1);
    });
  });

  it("finishes without failing when quota runs out", async () => {
    await withCleanDb(async () => {
      const { project, property } = await setup();
      const result = await processGscSiteHealth(
        { data: { projectGscPropertyId: property.id, projectId: project.id } },
        {
          createClient: async () =>
            client(new SearchConsoleApiError("quota", "QUOTA", 429)),
          sleep: async () => undefined,
          takeToken: async () => ({ ok: true as const }),
          drainQuota: async () => undefined,
          notifyAuthExpired: vi.fn(),
        },
      );
      expect(result).toMatchObject({ status: "quota", inspected: 0 });
    });
  });

  it("takes the reauth path once on an auth error and does not retry", async () => {
    await withCleanDb(async () => {
      const { project, property } = await setup();
      const notifyAuthExpired = vi.fn();
      await expect(
        processGscSiteHealth(
          {
            data: { projectGscPropertyId: property.id, projectId: project.id },
          },
          {
            createClient: async () =>
              client(new SearchConsoleApiError("expired", "AUTH", 401)),
            sleep: async () => undefined,
            takeToken: async () => ({ ok: true as const }),
            drainQuota: async () => undefined,
            notifyAuthExpired,
          },
        ),
      ).rejects.toBeInstanceOf(UnrecoverableError);
      expect(notifyAuthExpired).toHaveBeenCalledTimes(1);
      expect(notifyAuthExpired).toHaveBeenCalledWith({
        projectId: project.id,
        projectGscPropertyId: property.id,
        trigger: "gsc-site-health",
      });
    });
  });

  it("records a lost permission as the property's sync error and does not throw", async () => {
    await withCleanDb(async () => {
      const { project, property } = await setup();
      const publishEvent = vi.fn(async () => undefined);
      const result = await processGscSiteHealth(
        { data: { projectGscPropertyId: property.id, projectId: project.id } },
        {
          createClient: async () =>
            client(new SearchConsoleApiError("no access", "PERMISSION", 403)),
          sleep: async () => undefined,
          takeToken: async () => ({ ok: true as const }),
          drainQuota: async () => undefined,
          notifyAuthExpired: vi.fn(),
          publishEvent,
        },
      );
      expect(result).toMatchObject({
        status: "permission",
        message: "no access",
      });
      expect(publishEvent).toHaveBeenCalledWith(
        project.id,
        expect.objectContaining({ type: "error" }),
        { projectGscPropertyId: property.id },
      );
    });
  });
});
