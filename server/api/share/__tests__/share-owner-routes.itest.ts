import { beforeAll, expect, it, vi } from "vitest";

import {
  callEndpoint,
  callEndpointWithResponse,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

type Handler = Parameters<typeof callEndpoint>[0];
let list: Handler;
let create: Handler;
let revoke: Handler;

beforeAll(async () => {
  list = (await import("../../projects/[cuid]/share-links/index.get")).default;
  create = (await import("../../projects/[cuid]/share-links/index.post"))
    .default;
  revoke = (await import("../../projects/[cuid]/share-links/[linkCuid].delete"))
    .default;
});

const params = { cuid: "so-project" };
const body = {
  view: "serp_overview",
  periodDays: 28,
  expiresInDays: 30,
  locale: "de",
};

async function setup() {
  const owner = (await makeUser({ id: "so-owner" })).id;
  await makeProject({ userId: owner, cuid: "so-project" });
  await mockSession(owner);
}

describeIntegration("share link routes of the owner", () => {
  it("creates with 201, lists and revokes", async () => {
    await withCleanDb(async () => {
      await setup();
      const created = await callEndpointWithResponse<{
        url: string;
        link: { cuid: string };
      }>(create, { method: "POST", params, body });
      expect(created.statusCode).toBe(201);
      expect(created.body.url).toContain("/s/");

      const listed = await callEndpoint<{ links: unknown[] }>(list, {
        method: "GET",
        params,
      });
      expect(listed.links).toHaveLength(1);

      const revoked = await callEndpoint<{ link: { status: string } }>(revoke, {
        method: "DELETE",
        params: { ...params, linkCuid: created.body.link.cuid },
      });
      expect(revoked.link.status).toBe("revoked");
    });
  });

  it.each([
    { ...body, periodDays: 30 },
    { ...body, expiresInDays: 1 },
    { ...body, expiresInDays: undefined },
    { ...body, view: "gsc_overview" },
    { ...body, locale: "fr" },
    { ...body, password: "x" },
  ])("rejects the body %j", async (invalid) => {
    await withCleanDb(async () => {
      await setup();
      await expect(
        callEndpoint(create, { method: "POST", params, body: invalid }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });
  });

  it("needs a session", async () => {
    await withCleanDb(async () => {
      await setup();
      await mockSession(null);
      for (const [handler, method] of [
        [list, "GET"],
        [create, "POST"],
        [revoke, "DELETE"],
      ] as const) {
        await expect(
          callEndpoint(handler, { method, params, body }),
        ).rejects.toMatchObject({ statusCode: 401 });
      }
    });
  });
});
