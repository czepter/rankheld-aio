// This test freezes server/api/projects/index.post.ts's current response
// contract exactly as it behaves today, bugs included. Sub-project 5 moves
// this endpoint's queries onto the service layer; this snapshot is the gate
// that move must reproduce byte-for-byte.

import { beforeAll, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import { makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

describeIntegration("POST /api/projects characterization", () => {
  let handler: typeof import("#server/api/projects/index.post").default;

  beforeAll(async () => {
    handler = (await import("#server/api/projects/index.post")).default;
  });

  it("matches the committed response contract, normalizing the rootUrl and defaulting name to hostname", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "create-project-owner" });
      await mockSession(owner.id);

      const result = await callEndpoint<{
        project: { id: string; name: string; domain: string };
      }>(handler, {
        body: { rootUrl: "example.com/some/path?query=1#hash" },
      });

      expect(result.project).toMatchObject({
        id: expect.any(String),
        name: "example.com",
        domain: "https://example.com",
      });
      expect(result).toMatchSnapshot({
        project: { id: expect.any(String) },
      });
    });
  });

  it("uses an explicit trimmed name over the hostname fallback", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "create-project-owner-name" });
      await mockSession(owner.id);

      const result = await callEndpoint<{
        project: { id: string; name: string; domain: string };
      }>(handler, {
        body: { rootUrl: "https://example.com", name: "  My Project  " },
      });

      expect(result.project).toMatchObject({
        name: "My Project",
        domain: "https://example.com",
      });
    });
  });

  it("accepts the legacy `url` field when `rootUrl` is absent", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "create-project-owner-legacy" });
      await mockSession(owner.id);

      const result = await callEndpoint<{
        project: { id: string; name: string; domain: string };
      }>(handler, { body: { url: "https://legacy.example.com" } });

      expect(result.project).toMatchObject({
        name: "legacy.example.com",
        domain: "https://legacy.example.com",
      });
    });
  });

  it("returns 401 when unauthenticated", async () => {
    await withCleanDb(async () => {
      await mockSession(null);

      await expect(
        callEndpoint(handler, { body: { rootUrl: "https://example.com" } }),
      ).rejects.toMatchObject({ statusCode: 401 });
    });
  });

  it("returns 400 when rootUrl/url is missing", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "create-project-owner-missing" });
      await mockSession(owner.id);

      await expect(
        callEndpoint(handler, { body: {} }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });
  });

  it("returns 400 for an unparsable rootUrl", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "create-project-owner-invalid" });
      await mockSession(owner.id);

      await expect(
        callEndpoint(handler, { body: { rootUrl: "http://" } }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });
  });
});
