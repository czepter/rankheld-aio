import { beforeAll, beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { gscDaily, syncEvents } from "#server/db/schema.postgres";
import { recordProjectSyncEvent } from "#server/services/events/project-events";
import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import { makeGscProperty, makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, truncateAll } from "#server/test/harness";
import type { ProjectEvent } from "#shared/types/events";
import { germanT } from "../../../../../app/test/locale-t";
import { syncEventText } from "../../../../../app/utils/project-syncs-state";

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

// The overview asks Redis for the Google quota; its value is not at issue.
vi.mock("#server/utils/rate-limiter", () => ({
  getRateLimiter: async () => ({
    getStatus: async () => ({ allowed: true, remaining: 1000, resetAt: 0 }),
  }),
}));

installNitroGlobals();

const at = (minute: number) =>
  `2026-12-01T10:${String(minute).padStart(2, "0")}:00.000Z`;

const EVENTS = [
  ["progress", { task: "gsc-backfill queued", percent_complete: 0 }],
  ["progress", { task: "gsc-incremental queued", percent_complete: 0 }],
  ["gsc-backfill-complete", { level: "daily", total_rows_written: 12345 }],
  ["gsc-incremental-complete", { rows_written: 1, property_id: 1 }],
  ["ga-backfill-complete", { daily_rows: 480, landing_page_rows: 12000 }],
  ["ga-incremental-complete", { daily_rows: 1, landing_page_rows: 0 }],
  ["error", { message: "GSC error (QUERY_ERROR): x" }],
] as const;

const CODES = [
  "sync_error",
  "analytics_sync_done",
  "analytics_backfill_done",
  "incremental_done",
  "backfill_done",
  "incremental_queued",
  "backfill_queued",
];

type Item = Parameters<typeof syncEventText>[0] & {
  message: { code: string } | null;
};

describeIntegration("the sync log routes send codes", () => {
  beforeEach(truncateAll);

  let overview: typeof import("#server/api/projects/[cuid]/syncs.get").default;
  let events: typeof import("#server/api/projects/[cuid]/syncs/events.get").default;

  beforeAll(async () => {
    overview = (await import("#server/api/projects/[cuid]/syncs.get")).default;
    events = (await import("#server/api/projects/[cuid]/syncs/events.get"))
      .default;
  });

  async function world() {
    const owner = await makeUser({ id: "syncs-owner" });
    const project = await makeProject({ userId: owner.id });
    const property = await makeGscProperty({
      projectId: project.id,
      userId: owner.id,
    });
    for (const [index, [type, metadata]] of EVENTS.entries()) {
      // Written by the real writer, so the stored text is what rows hold.
      await recordProjectSyncEvent(
        project.id,
        { type, metadata, timestamp: at(index) } as ProjectEvent,
        { projectGscPropertyId: property.id },
      );
    }
    await mockSession(owner.id);
    return { project, property };
  }

  it("in the overview, with data levels by id only", async () => {
    const { project, property } = await world();
    await db.insert(gscDaily).values({
      projectGscPropertyId: property.id,
      date: "2026-11-30",
      clicks: 1,
      impressions: 10,
      ctr: 0.1,
      position: 4,
    });

    const result = (await callEndpoint(overview, {
      params: { cuid: project.cuid },
    })) as {
      backfill: { levels: Record<string, unknown>[] };
      events: { items: Item[] };
      lastActivity: Item;
    };

    expect(result.events.items.map((item) => item.message?.code)).toEqual(
      CODES,
    );
    expect(result.lastActivity.message?.code).toBe("sync_error");
    expect(result.backfill.levels[0]!.level).toBe("daily");
    expect(result.backfill.levels[0]).not.toHaveProperty("label");
    expect(result.backfill).not.toHaveProperty("currentTask");
  });

  it("in the paged log, wording the same German as the stored row", async () => {
    const { project } = await world();

    const result = (await callEndpoint(events, {
      params: { cuid: project.cuid },
    })) as { items: Item[] };

    expect(result.items.map((item) => item.message?.code)).toEqual(CODES);
    for (const item of result.items) {
      const shown = syncEventText(item, germanT, "de");
      // A queued row stores the task id; its words came from the reader.
      if (item.message!.code.endsWith("_queued")) continue;
      expect(shown).toEqual({ title: item.title, detail: item.detail });
    }
  });

  it("without a code for a row that lacks the facts", async () => {
    const { project, property } = await world();
    await db.insert(syncEvents).values({
      cuid: "syncs-old-row",
      projectId: project.id,
      projectGscPropertyId: property.id,
      type: "gsc-backfill-complete",
      title: "Backfill daily abgeschlossen",
      detail: "5 Zeilen",
      createdAt: new Date(at(30)),
    });

    const result = (await callEndpoint(events, {
      params: { cuid: project.cuid },
      query: { limit: "1" },
    })) as { items: Item[] };

    expect(result.items[0]).toMatchObject({
      message: null,
      title: "Backfill daily abgeschlossen",
      detail: "5 Zeilen",
    });
  });
});
