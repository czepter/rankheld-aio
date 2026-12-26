/**
 * The access matrix of every team route (ADR-013): each team entry of the
 * registry (server/test/route-capabilities.ts) is called as team owner, team
 * editor, team viewer, stranger, removed member, the owner of a property in no
 * team of theirs, and a signed-out visitor. The team door is wrapped to record
 * what it was asked and answered, and to stop the handler once access is
 * granted. The second half calls the same routes with `teams.enabled` off.
 */
import * as h3 from "h3";
import { eq } from "drizzle-orm";
import { beforeAll, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  projects,
  teamInvitations,
  teamMembers,
  teams,
} from "#server/db/schema.postgres";
import { updateInstanceSettings } from "#server/services/settings/instance-settings";
import { callEndpoint, mockSession } from "#server/test/endpoint";
import {
  makeProject,
  makeTeam,
  makeTeamMember,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import {
  ROUTE_CAPABILITIES,
  routeKeyFromFile,
} from "#server/test/route-capabilities";
import { ROUTE_PROBES } from "#server/test/route-probes";
import { roleHasTeamCapability } from "~~/shared/utils/team-capabilities";

import type { ProjectRole } from "~~/shared/utils/project-capabilities";
import type { TeamCapability } from "~~/shared/utils/team-capabilities";

for (const [name, value] of Object.entries(h3)) {
  if (typeof value === "function") {
    (globalThis as Record<string, unknown>)[name] ??= value;
  }
}

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

const door = vi.hoisted(() => ({
  calls: [] as Array<{ capability: string; outcome: string }>,
  stop: true,
}));

class DoorReached extends Error {}

vi.mock("#server/services/teams/access", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("#server/services/teams/access")>();
  return {
    requireTeamAccess: async (
      ...args: Parameters<typeof real.requireTeamAccess>
    ) => {
      const capability = args[2];
      let access;
      try {
        access = await real.requireTeamAccess(...args);
      } catch (error) {
        door.calls.push({
          capability,
          outcome: String((error as { statusCode?: number }).statusCode),
        });
        throw error;
      }
      door.calls.push({ capability, outcome: "granted" });
      if (door.stop) throw new DoorReached();
      return access;
    },
  };
});

const files = import.meta.glob(
  [
    "/server/api/teams/**/*.{get,post,put,patch,delete}.ts",
    "!/server/api/teams/**/__tests__/**",
  ],
  { import: "default" },
) as Record<string, () => Promise<(event: h3.H3Event) => unknown>>;

const routes = Object.entries(files)
  .map(([file, load]) => ({ load, key: routeKeyFromFile(file) }))
  .sort((a, b) => a.key.localeCompare(b.key));

const ACTORS = [
  "owner",
  "editor",
  "viewer",
  "stranger",
  "removed",
  "propertyOwner",
  "anonymous",
] as const;
type Actor = (typeof ACTORS)[number];

const ROLE_OF: Partial<Record<Actor, ProjectRole>> = {
  owner: "owner",
  editor: "editor",
  viewer: "viewer",
};

type World = {
  ids: Record<Exclude<Actor, "anonymous">, string>;
  params: Record<string, string>;
};

async function buildWorld(): Promise<World> {
  const owner = (await makeUser({ id: "tm-owner" })).id;
  const editor = (await makeUser({ id: "tm-editor" })).id;
  const viewer = (await makeUser({ id: "tm-viewer" })).id;
  const stranger = (await makeUser({ id: "tm-stranger" })).id;
  const removed = (await makeUser({ id: "tm-removed" })).id;
  const propertyOwner = (await makeUser({ id: "tm-property-owner" })).id;
  await updateInstanceSettings(owner, { "teams.enabled": true });
  const project = await makeProject({ userId: owner, cuid: "tm-project" });
  await makeProject({ userId: propertyOwner, cuid: "tm-own" });
  const team = await makeTeam({ userId: owner, projectIds: [project.id] });
  const editorRow = await makeTeamMember({
    teamId: team.id,
    userId: editor,
    role: "editor",
  });
  await makeTeamMember({ teamId: team.id, userId: viewer, role: "viewer" });
  await makeTeamMember({ teamId: team.id, userId: removed, role: "editor" });
  await db.delete(teamMembers).where(eq(teamMembers.userId, removed));
  await db.insert(teamInvitations).values({
    teamId: team.id,
    email: "open@example.com",
    role: "viewer",
    tokenSha256: "tm-hash",
    expiresAt: new Date(Date.now() + 86_400_000),
  });
  const [invitation] = await db.select().from(teamInvitations);
  return {
    ids: { owner, editor, viewer, stranger, removed, propertyOwner },
    params: {
      teamCuid: team.cuid,
      memberCuid: editorRow.cuid,
      invitationCuid: invitation!.cuid,
    },
  };
}

async function call(
  world: World,
  actor: Actor,
  key: string,
  handler: (event: h3.H3Event) => unknown,
) {
  await mockSession(actor === "anonymous" ? null : world.ids[actor]);
  door.calls.length = 0;
  const method = key.split(" ")[0]!;
  const probe = ROUTE_PROBES[key as never] as { body?: unknown } | undefined;
  let statusCode: number | undefined;
  let body: unknown;
  try {
    body = await callEndpoint(handler as never, {
      method,
      params: world.params,
      query: {},
      ...(method === "GET" || method === "DELETE"
        ? {}
        : { body: probe?.body ?? {} }),
    });
  } catch (error) {
    statusCode = (error as { statusCode?: number }).statusCode;
  }
  return { statusCode, body, calls: [...door.calls] };
}

describeIntegration("team routes: access by role", () => {
  let world: World;

  beforeAll(async () => {
    world = await withCleanDb(buildWorld);
  });

  it("knows every team route of the registry", () => {
    expect(routes.map((route) => route.key)).toEqual(
      Object.keys(ROUTE_CAPABILITIES)
        .filter((key) => key.includes(" /api/teams"))
        .sort(),
    );
    expect(routes.length).toBeGreaterThanOrEqual(14);
  });

  for (const { key, load } of routes) {
    it(key, async () => {
      const entry = ROUTE_CAPABILITIES[key];
      expect(entry, `${key} has no registry entry`).toBeDefined();
      // The two routes without a team in the path are covered in teams.itest.
      if (entry!.capability === "none") return;
      const capability = entry!.capability as TeamCapability;
      const handler = await load();
      door.stop = true;
      for (const actor of ACTORS) {
        const result = await call(world, actor, key, handler);
        const label = `${key} as ${actor}`;
        if (actor === "anonymous") {
          expect(result.statusCode, label).toBe(401);
          expect(result.calls, label).toEqual([]);
          continue;
        }
        const first = result.calls[0];
        expect(first, `${label}: never reached the team door`).toBeDefined();
        expect(first!.capability, label).toBe(capability);
        const role = ROLE_OF[actor];
        if (!role) {
          expect(first!.outcome, label).toBe("404");
          expect(result.statusCode, label).toBe(404);
          continue;
        }
        const allowed = roleHasTeamCapability(role, capability);
        expect(first!.outcome, label).toBe(allowed ? "granted" : "403");
        if (!allowed) expect(result.statusCode, label).toBe(403);
      }
    });
  }

  it("lists and creates only the caller's own teams", async () => {
    door.stop = false;
    const list = routes.find((route) => route.key === "GET /api/teams")!;
    const handler = await list.load();
    for (const actor of ACTORS) {
      const result = await call(world, actor, list.key, handler);
      if (actor === "anonymous") {
        expect(result.statusCode).toBe(401);
        continue;
      }
      const names = (result.body as { teams: unknown[] }).teams;
      expect(names.length, actor).toBe(ROLE_OF[actor] ? 1 : 0);
    }
    const create = routes.find((route) => route.key === "POST /api/teams")!;
    const post = await create.load();
    expect((await call(world, "anonymous", create.key, post)).statusCode).toBe(
      401,
    );
    const made = await call(world, "stranger", create.key, post);
    expect(made.body).toMatchObject({ team: { role: "owner", name: "Probe" } });
  });
});

describeIntegration("team routes with teams.enabled off", () => {
  let world: World;

  beforeAll(async () => {
    world = await withCleanDb(async () => {
      const built = await buildWorld();
      await updateInstanceSettings(built.ids.owner, {
        "teams.enabled": false,
      });
      return built;
    });
  });

  const snapshot = async () => ({
    teams: await db.select().from(teams),
    members: await db.select().from(teamMembers),
    invitations: await db.select().from(teamInvitations),
    projects: await db.select().from(projects),
  });

  /* Taking access away stays possible, see `teams/gate.ts`. */
  const revoking = new Set([
    "DELETE /api/teams/:teamCuid/members/:memberCuid",
    "POST /api/teams/:teamCuid/leave",
  ]);

  it("still lets the owner remove a member and a member leave", async () => {
    const leave = routes.find(
      (route) => route.key === "POST /api/teams/:teamCuid/leave",
    )!;
    const result = await call(world, "owner", leave.key, await leave.load());
    // The service answered: the owner may not leave, rather than "no such route".
    expect(result.statusCode).toBe(409);
    expect(
      [...revoking].every((key) => routes.some((r) => r.key === key)),
    ).toBe(true);
  });

  for (const { key, load } of routes.filter(
    (route) => !revoking.has(route.key),
  )) {
    it(`${key} is dark for everybody and changes nothing`, async () => {
      const handler = await load();
      const before = await snapshot();
      door.stop = false;
      for (const actor of ACTORS) {
        const result = await call(world, actor, key, handler);
        expect(result.statusCode, `${key} as ${actor}`).toBe(
          actor === "anonymous" ? 401 : 404,
        );
      }
      expect(await snapshot()).toEqual(before);
    });
  }
});
