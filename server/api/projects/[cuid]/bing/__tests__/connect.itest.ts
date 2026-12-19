// The Bing connect, disconnect and status routes: 401 without a session, 404
// for a foreign project (also with an invalid body), 400 for an invalid body,
// and the 200 "not connected" status. TEST_DATABASE_URL only.

import { beforeAll, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

type Handler =
  typeof import("#server/api/projects/[cuid]/bing/status.get").default;

describeIntegration("Bing connect, disconnect and status routes", () => {
  let connectPost: Handler;
  let connectDelete: Handler;
  let statusGet: Handler;

  beforeAll(async () => {
    connectPost = (await import("#server/api/projects/[cuid]/bing/connect.post"))
      .default as Handler;
    connectDelete = (
      await import("#server/api/projects/[cuid]/bing/connect.delete")
    ).default as Handler;
    statusGet = (await import("#server/api/projects/[cuid]/bing/status.get"))
      .default as Handler;
  });

  it("answers 401 without a session", async () => {
    await withCleanDb(async () => {
      await mockSession(null);
      const calls = [
        callEndpoint(connectPost, {
          params: { cuid: "any" },
          body: { bingConnectionId: 1, siteUrl: "https://example.com/" },
        }),
        callEndpoint(connectDelete, {
          params: { cuid: "any" },
          method: "DELETE",
        }),
        callEndpoint(statusGet, { params: { cuid: "any" } }),
      ];
      for (const call of calls) {
        await expect(call).rejects.toMatchObject({ statusCode: 401 });
      }
    });
  });

  it("answers 404 for a foreign project, also with an invalid body", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id });
      const stranger = await makeUser();
      await mockSession(stranger.id);

      await expect(
        callEndpoint(connectPost, {
          params: { cuid: project.cuid },
          body: { bingConnectionId: 1, siteUrl: "https://example.com/" },
        }),
      ).rejects.toMatchObject({ statusCode: 404 });
      await expect(
        callEndpoint(connectPost, {
          params: { cuid: project.cuid },
          body: { nonsense: true },
        }),
      ).rejects.toMatchObject({ statusCode: 404 });
      await expect(
        callEndpoint(connectDelete, {
          params: { cuid: project.cuid },
          method: "DELETE",
        }),
      ).rejects.toMatchObject({ statusCode: 404 });
      await expect(
        callEndpoint(statusGet, { params: { cuid: project.cuid } }),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  it("answers 400 for an invalid body on an owned project", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id });
      await mockSession(owner.id);

      for (const body of [
        {},
        { bingConnectionId: "1", siteUrl: "https://example.com/" },
        { bingConnectionId: 1, siteUrl: "" },
        { bingConnectionId: 1, siteUrl: "https://example.com/", extra: 1 },
      ]) {
        await expect(
          callEndpoint(connectPost, { params: { cuid: project.cuid }, body }),
        ).rejects.toMatchObject({ statusCode: 400 });
      }
    });
  });

  it("answers 200 with connected: false for a project without a Bing site", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id });
      await mockSession(owner.id);

      expect(
        await callEndpoint(statusGet, { params: { cuid: project.cuid } }),
      ).toMatchObject({ connected: false });
    });
  });
});
