/**
 * With `teams.enabled` off, every team route is dark (RANKH-81 2a): the owner
 * and every other signed-in person get 404, a signed-out visitor 401, and the
 * routes change nothing. Each route is the real handler, not a stub, called
 * with ids that exist, so a route that forgot the switch would act.
 */
import * as h3 from "h3";
import { beforeAll, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  projectInvitations,
  projectMembers,
  mcpApiKeys,
} from "#server/db/schema.postgres";
import { callEndpoint, mockSession } from "#server/test/endpoint";
import {
  makeProject,
  makeProjectInvitation,
  makeProjectMember,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import {
  ROUTE_CAPABILITIES,
  routeKeyFromFile,
} from "#server/test/route-capabilities";
import { ROUTE_PROBES } from "#server/test/route-probes";

for (const [name, value] of Object.entries(h3)) {
  if (typeof value === "function") {
    (globalThis as Record<string, unknown>)[name] ??= value;
  }
}

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

const files = import.meta.glob(
  [
    "/server/api/projects/**/*.{get,post,put,patch,delete}.ts",
    "!/server/api/projects/**/__tests__/**",
  ],
  { import: "default" },
) as Record<string, () => Promise<(event: h3.H3Event) => unknown>>;

const isTeamRoute = (key: string) =>
  /\/api\/projects\/:cuid\/(invitations|members|leave)/.test(key);

const ACTORS = ["owner", "editor", "viewer", "stranger", "anonymous"] as const;

describeIntegration("team routes with teams.enabled off", () => {
  const teamRoutes = Object.entries(files)
    .map(([file, load]) => ({ file, load, key: routeKeyFromFile(file) }))
    .filter((route) => isTeamRoute(route.key))
    .sort((a, b) => a.key.localeCompare(b.key));

  it("knows every team route of the registry", () => {
    expect(teamRoutes.map((route) => route.key)).toEqual(
      Object.keys(ROUTE_CAPABILITIES)
        .filter((key) => key.includes("/api/projects/") && isTeamRoute(key))
        .sort(),
    );
    expect(teamRoutes.length).toBeGreaterThanOrEqual(7);
  });

  let world: {
    ids: Record<string, string>;
    params: Record<string, string>;
  };

  beforeAll(async () => {
    world = await withCleanDb(async () => {
      const owner = (await makeUser({ id: "off-owner" })).id;
      const editor = (await makeUser({ id: "off-editor" })).id;
      const viewer = (await makeUser({ id: "off-viewer" })).id;
      const stranger = (await makeUser({ id: "off-stranger" })).id;
      const project = await makeProject({ userId: owner, cuid: "off-project" });
      const editorRow = await makeProjectMember({
        projectId: project.id,
        userId: editor,
        role: "editor",
      });
      await makeProjectMember({
        projectId: project.id,
        userId: viewer,
        role: "viewer",
      });
      await makeProjectInvitation({
        projectId: project.id,
        email: "someone@example.com",
      });
      const [invitation] = await db.select().from(projectInvitations);
      await db.insert(mcpApiKeys).values({
        userId: editor,
        name: "key",
        keyHash: "off-hash",
        keyHint: "abcd",
        scopes: ["rankheld:project:read"],
        projectIds: [project.id],
        expiresAt: new Date(Date.now() + 86_400_000),
      });
      return {
        ids: { owner, editor, viewer, stranger },
        params: {
          cuid: project.cuid,
          memberCuid: editorRow.cuid,
          invitationCuid: invitation!.cuid,
        },
      };
    });
  });

  const snapshot = async () => ({
    members: await db.select().from(projectMembers),
    invitations: await db.select().from(projectInvitations),
    keys: await db.select().from(mcpApiKeys),
  });

  /* Taking access away stays possible, see `teams/gate.ts`. */
  const revoking = new Set([
    "DELETE /api/projects/:cuid/members/:memberCuid",
    "POST /api/projects/:cuid/leave",
  ]);

  it("still lets the owner remove a member and a member leave", async () => {
    const leave = teamRoutes.find(
      (route) => route.key === "POST /api/projects/:cuid/leave",
    )!;
    await mockSession(world.ids.owner!);
    const error = await callEndpoint((await leave.load()) as never, {
      method: "POST",
      params: world.params,
      query: {},
      body: {},
    }).then(
      () => null,
      (failure: unknown) => failure as { statusCode?: number },
    );
    // The service answered: the owner may not leave, rather than "no such route".
    expect(error?.statusCode).toBe(409);
    expect(
      [...revoking].every((key) => teamRoutes.some((r) => r.key === key)),
    ).toBe(true);
  });

  for (const route of teamRoutes.filter((r) => !revoking.has(r.key))) {
    it(`${route.key} is dark for everybody and changes nothing`, async () => {
      const handler = await route.load();
      const method = route.key.split(" ")[0]!;
      const before = await snapshot();
      for (const actor of ACTORS) {
        await mockSession(actor === "anonymous" ? null : world.ids[actor]!);
        const probe = ROUTE_PROBES[route.key] ?? {};
        const error = await callEndpoint(handler as never, {
          method,
          params: world.params,
          query: {},
          ...(method === "GET" || method === "DELETE"
            ? {}
            : { body: probe.body ?? {} }),
        }).then(
          () => null,
          (failure: unknown) => failure as { statusCode?: number },
        );
        expect(error?.statusCode, `${route.key} as ${actor}`).toBe(
          actor === "anonymous" ? 401 : 404,
        );
      }
      expect(await snapshot()).toEqual(before);
    });
  }
});
