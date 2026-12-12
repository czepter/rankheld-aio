import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { backlinkSnapshots, user } from "#server/db/schema.postgres";
import { setDataForSeoTransport } from "#server/infra/provider/dataforseo-http";
import { updateBacklinkArchiveIntervalById } from "#server/repositories/project.repo";
import {
  clearProviderRedis,
  createFakeProvider,
} from "#server/test/backlinks-fake-provider";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

type Added = {
  name: string;
  data: Record<string, unknown>;
  opts: { jobId?: string; attempts?: number };
};

/**
 * A queue that behaves like BullMQ for the one thing the fan-out relies on: a
 * job id that already exists is not added again.
 */
const added: Added[] = [];
vi.mock("../../queues", () => ({
  queues: {
    backlinkArchive: {
      add: async (name: string, data: Added["data"], opts: Added["opts"]) => {
        if (added.some((job) => job.opts.jobId === opts.jobId)) return;
        added.push({ name, data, opts });
      },
    },
  },
}));

const { processBacklinkArchive } = await import("../backlink-archive");
const { updateInstanceSettings } =
  await import("#server/services/settings/instance-settings");

const fake = createFakeProvider();

async function setup() {
  await db
    .insert(user)
    .values({
      id: "admin-1",
      name: "Admin",
      email: "admin@example.com",
      emailVerified: true,
      role: "admin",
    })
    .onConflictDoNothing();
  await updateInstanceSettings("admin-1", { "backlinks.enabled": true });
  const owner = await makeUser();
  const on = await makeProject({
    userId: owner.id,
    rootUrl: "https://example.com",
  });
  const on2 = await makeProject({
    userId: owner.id,
    rootUrl: "https://example.net",
  });
  const off = await makeProject({
    userId: owner.id,
    rootUrl: "https://example.org",
  });
  await updateBacklinkArchiveIntervalById(on.id, "weekly");
  await updateBacklinkArchiveIntervalById(on2.id, "daily");
  return { on, on2, off };
}

describeIntegration("backlink archive worker", () => {
  beforeEach(async () => {
    added.length = 0;
    fake.reset();
    process.env.DATAFORSEO_LOGIN = "test-login";
    process.env.DATAFORSEO_PASSWORD = "test-password";
    setDataForSeoTransport(fake.transport);
    await clearProviderRedis();
  });

  afterEach(() => {
    setDataForSeoTransport(null);
    Reflect.deleteProperty(process.env, "DATAFORSEO_LOGIN");
    Reflect.deleteProperty(process.env, "DATAFORSEO_PASSWORD");
  });

  it("fans out one job per due project, without retries, and a second fan-out adds none", async () => {
    await withCleanDb(async () => {
      const { on, on2 } = await setup();

      const first = await processBacklinkArchive({ data: {} });
      const second = await processBacklinkArchive({ data: {} });

      expect(first).toEqual({ due: 2 });
      expect(second).toEqual({ due: 2 });
      expect(added.map((job) => job.data.projectCuid).sort()).toEqual(
        [on.cuid, on2.cuid].sort(),
      );
      for (const job of added) {
        expect(job.opts.attempts).toBe(1);
        expect(job.opts.jobId).toMatch(
          /^backlink-archive-\d+-\d{4}-\d{2}-\d{2}$/,
        );
      }
      expect(fake.sent).toHaveLength(0);
    });
  });

  it("a project job sends at most one request, however often it runs", async () => {
    await withCleanDb(async () => {
      const { on } = await setup();

      const results = [];
      for (let i = 0; i < 3; i += 1) {
        results.push(
          await processBacklinkArchive({ data: { projectCuid: on.cuid } }),
        );
      }

      expect(fake.sent).toHaveLength(1);
      expect(results[0]).toMatchObject({ status: "recorded" });
      expect(results.slice(1)).toEqual([
        { status: "skipped", reason: "not_due" },
        { status: "skipped", reason: "not_due" },
      ]);
      expect(await db.select().from(backlinkSnapshots)).toHaveLength(1);
    });
  });

  it("a fan-out after a billed failure does not list the project again", async () => {
    await withCleanDb(async () => {
      const { on } = await setup();
      fake.failSummaryWith = 50000;
      await expect(
        processBacklinkArchive({ data: { projectCuid: on.cuid } }),
      ).rejects.toMatchObject({ code: "provider_failed" });
      added.length = 0;

      const fanOut = await processBacklinkArchive({ data: {} });

      // The daily project is still due; the weekly one waits its week.
      expect(fanOut).toEqual({ due: 1 });
      expect(added.map((job) => job.data.projectCuid)).not.toContain(on.cuid);
    });
  });
});
