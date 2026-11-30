import { beforeAll, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  makePage,
  makeProject,
  makeSerpKeyword,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

async function track(
  projectId: number,
  keyword: string,
  device: string,
  active = true,
) {
  /* One unit per text and device, shared between projects as in production. */
  const unit = await makeSerpKeyword({
    keyword,
    normalizedKeyword: keyword,
    device,
  });
  await makeTrackedKeyword({
    projectId,
    serpKeywordId: unit.id,
    keyword,
    normalizedKeyword: keyword,
    active,
  });
}

describeIntegration("GET /api/user/usage", () => {
  let handler: typeof import("#server/api/user/usage.get").default;

  beforeAll(async () => {
    handler = (await import("#server/api/user/usage.get")).default;
  });

  it("counts only the user's own rows, over all properties", async () => {
    await withCleanDb(async () => {
      const a = await makeUser({ id: "usage-a" });
      const b = await makeUser({ id: "usage-b" });
      const first = await makeProject({ userId: a.id });
      const second = await makeProject({ userId: a.id });
      const foreign = await makeProject({ userId: b.id });

      await track(first.id, "usage one", "desktop");
      await track(first.id, "usage one", "mobile");
      await track(second.id, "usage two", "desktop");
      await track(second.id, "usage paused", "desktop", false);
      await track(foreign.id, "usage foreign", "desktop");

      await makePage({ projectId: first.id, url: "https://a.example/1" });
      await makePage({
        projectId: second.id,
        url: "https://a.example/gone",
        statusCode: 404,
      });
      for (const path of ["1", "2", "3"]) {
        await makePage({
          projectId: foreign.id,
          url: `https://b.example/${path}`,
        });
      }

      await mockSession(a.id);
      /* A parameter naming another user changes nothing. */
      expect(await callEndpoint(handler, { query: { userId: b.id } })).toEqual({
        trackedKeywords: 3,
        pages: 2,
      });

      await mockSession(b.id);
      expect(await callEndpoint(handler)).toEqual({
        trackedKeywords: 1,
        pages: 3,
      });
    });
  });

  it("answers zeros for a user without projects", async () => {
    await withCleanDb(async () => {
      const other = await makeUser({ id: "usage-other" });
      const project = await makeProject({ userId: other.id });
      await makePage({ projectId: project.id, url: "https://o.example/" });
      const empty = await makeUser({ id: "usage-empty" });

      await mockSession(empty.id);
      expect(await callEndpoint(handler)).toEqual({
        trackedKeywords: 0,
        pages: 0,
      });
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
