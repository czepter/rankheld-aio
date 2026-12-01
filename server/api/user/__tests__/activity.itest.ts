import { beforeAll, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import { makeProject, makeSyncEvent, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

describeIntegration("GET /api/user/activity", () => {
  let handler: typeof import("#server/api/user/activity.get").default;

  beforeAll(async () => {
    handler = (await import("#server/api/user/activity.get")).default;
  });

  it("lists the user's newest known events, never another user's", async () => {
    await withCleanDb(async () => {
      const a = await makeUser({ id: "activity-a" });
      const b = await makeUser({ id: "activity-b" });
      const mine = await makeProject({
        userId: a.id,
        cuid: "activity-mine",
        name: "Mine",
      });
      const foreign = await makeProject({ userId: b.id });

      await makeSyncEvent({
        projectId: mine.id,
        type: "serp-measurement-complete",
        title: "secret internal title",
        detail: "secret detail",
        createdAt: new Date("2026-11-29T04:40:00.000Z"),
      });
      await makeSyncEvent({
        projectId: mine.id,
        type: "gsc-incremental-complete",
        createdAt: new Date("2026-11-29T05:02:00.000Z"),
      });
      /* A progress tick has no phrase and is not listed. */
      await makeSyncEvent({
        projectId: mine.id,
        type: "progress",
        createdAt: new Date("2026-11-30T05:02:00.000Z"),
      });
      await makeSyncEvent({
        projectId: foreign.id,
        type: "gsc-incremental-complete",
        createdAt: new Date("2026-11-30T09:00:00.000Z"),
      });

      await mockSession(a.id);
      const result = await callEndpoint<{
        items: Array<Record<string, unknown>>;
      }>(handler, { query: { userId: b.id } });

      expect(result.items).toEqual([
        {
          at: "2026-11-29T05:02:00.000Z",
          project: { id: "activity-mine", name: "Mine" },
          area: "search-console",
          what: "Daten aktualisiert",
        },
        {
          at: "2026-11-29T04:40:00.000Z",
          project: { id: "activity-mine", name: "Mine" },
          area: "serp",
          what: "Rankings aktualisiert",
        },
      ]);
      expect(JSON.stringify(result)).not.toContain("secret");
    });
  });

  it("caps the list at five and answers empty without projects", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "activity-cap" });
      const project = await makeProject({ userId: user.id });
      for (let day = 1; day <= 7; day++) {
        await makeSyncEvent({
          projectId: project.id,
          type: "page-discovery",
          createdAt: new Date(`2026-11-0${day}T05:00:00.000Z`),
        });
      }
      await mockSession(user.id);
      const result = await callEndpoint<{ items: unknown[] }>(handler);
      expect(result.items).toHaveLength(5);

      const empty = await makeUser({ id: "activity-empty" });
      await mockSession(empty.id);
      expect(await callEndpoint(handler)).toEqual({ items: [] });
    });
  });

  it("answers 401 without a session", async () => {
    await withCleanDb(async () => {
      await mockSession(null);
      await expect(callEndpoint(handler)).rejects.toMatchObject({
        statusCode: 401,
      });
    });
  });
});
