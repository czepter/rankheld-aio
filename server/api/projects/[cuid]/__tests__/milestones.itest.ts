import type { EventHandler } from "h3";
import { beforeAll, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import { makeAnnotation, makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import {
  MILESTONE_KEYS,
  type MilestonesResponse,
} from "~~/shared/types/milestones";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

let handler: EventHandler;

beforeAll(async () => {
  handler = (await import("#server/api/projects/[cuid]/milestones.get"))
    .default as EventHandler;
});

async function statusOf(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error) {
    return (error as { statusCode: number }).statusCode;
  }
  return 200;
}

describeIntegration("GET /api/projects/[cuid]/milestones", () => {
  it("answers 401 without a session and 404 for someone else's project", () =>
    withCleanDb(async () => {
      const owner = await makeUser({ id: "milestone-owner" });
      const stranger = await makeUser({ id: "milestone-stranger" });
      const project = await makeProject({
        userId: owner.id,
        cuid: "milestone-p",
      });
      const call = () =>
        callEndpoint(handler, { params: { cuid: project.cuid } });

      await mockSession(null);
      expect(await statusOf(call)).toBe(401);
      await mockSession(stranger.id);
      expect(await statusOf(call)).toBe(404);
    }));

  it("returns the five tracks in order, with the finished measures", () =>
    withCleanDb(async () => {
      const user = await makeUser({ id: "milestone-user" });
      const project = await makeProject({
        userId: user.id,
        cuid: "milestone-q",
      });
      await makeAnnotation({
        projectId: project.id,
        userId: user.id,
        date: "2026-07-10",
        kind: "measure",
        status: "done",
      });
      await mockSession(user.id);

      const { tracks } = await callEndpoint<MilestonesResponse>(handler, {
        params: { cuid: project.cuid },
      });
      expect(tracks.map((track) => track.key)).toEqual([...MILESTONE_KEYS]);
      expect(tracks.map((track) => track.state)).toEqual([
        "missing",
        "missing",
        "missing",
        "missing",
        "ready",
      ]);
      const measures = tracks.at(-1)!;
      expect(measures.levels[0]!.reachedOn).toBe("2026-07-10");
      expect(measures.series[0]).toEqual({ date: "2026-07-10", value: 1 });
    }));
});
