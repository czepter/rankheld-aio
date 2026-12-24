/**
 * The access matrix of every project route (RANKH-81): each entry of the
 * registry (server/test/route-capabilities.ts) is called as owner, editor,
 * viewer, stranger, removed member and signed-out visitor, and as team editor,
 * team viewer, member of a foreign team and removed team member (ADR-013).
 * The project door is
 * wrapped to record what it was asked and what it answered, and to stop the
 * handler the moment access is granted, so no route does any work here.
 */
import { writeFileSync } from "node:fs";

import * as h3 from "h3";
import { and, eq } from "drizzle-orm";
import { beforeAll, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { projectMembers, teamMembers } from "#server/db/schema.postgres";
import { updateInstanceSettings } from "#server/services/settings/instance-settings";
import { callEndpoint, mockSession } from "#server/test/endpoint";
import {
  makeProject,
  makeProjectMember,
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
import { roleHasCapability } from "~~/shared/utils/project-capabilities";

import type {
  Capability,
  ProjectRole,
} from "~~/shared/utils/project-capabilities";

// Every h3 helper a handler may use without importing it (Nitro auto-imports).
for (const [name, value] of Object.entries(h3)) {
  if (typeof value === "function") {
    (globalThis as Record<string, unknown>)[name] ??= value;
  }
}

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

type DoorCall = { door: string; capability: Capability; outcome: string };

const door = vi.hoisted(() => ({
  calls: [] as Array<{ door: string; capability: string; outcome: string }>,
}));

class DoorReached extends Error {}

const outcomeOf = (error: unknown) =>
  String((error as { statusCode?: number }).statusCode ?? "error");

vi.mock("#server/services/projects/access", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("#server/services/projects/access")>();
  return {
    ...real,
    requireProjectAccess: async (
      ...args: Parameters<typeof real.requireProjectAccess>
    ) => {
      const capability = args[2];
      try {
        await real.requireProjectAccess(...args);
      } catch (error) {
        door.calls.push({
          door: "requireProjectAccess",
          capability,
          outcome: outcomeOf(error),
        });
        throw error;
      }
      door.calls.push({
        door: "requireProjectAccess",
        capability,
        outcome: "granted",
      });
      throw new DoorReached();
    },
    findProjectAccessOrNull: async (
      ...args: Parameters<typeof real.findProjectAccessOrNull>
    ) => {
      const capability = args[2];
      try {
        const found = await real.findProjectAccessOrNull(...args);
        door.calls.push({
          door: "findProjectAccessOrNull",
          capability,
          outcome: found ? "granted" : "404",
        });
        if (found) throw new DoorReached();
        return found;
      } catch (error) {
        if (error instanceof DoorReached) throw error;
        door.calls.push({
          door: "findProjectAccessOrNull",
          capability,
          outcome: outcomeOf(error),
        });
        throw error;
      }
    },
  };
});

vi.mock("#server/utils/project-access-event", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("#server/utils/project-access-event")>();
  return {
    requireProjectAccessForEvent: async (
      ...args: Parameters<typeof real.requireProjectAccessForEvent>
    ) => {
      const capability = args[1];
      const before = door.calls.length;
      try {
        // Ends in the wrapped requireProjectAccess above, so a granted call
        // leaves here as DoorReached.
        await real.requireProjectAccessForEvent(...args);
      } catch (error) {
        // One answer, under this door's name, not the inner one's as well.
        door.calls.splice(before);
        // 401 is the session, not the project: not a door answer.
        if ((error as { statusCode?: number }).statusCode !== 401) {
          door.calls.push({
            door: "requireProjectAccessForEvent",
            capability,
            outcome:
              error instanceof DoorReached ? "granted" : outcomeOf(error),
          });
        }
        throw error;
      }
      throw new Error("requireProjectAccess was not reached");
    },
  };
});

const files = import.meta.glob(
  [
    "/server/api/projects/**/*.{get,post,put,patch,delete}.ts",
    "!/server/api/projects/**/__tests__/**",
  ],
  { import: "default" },
) as Record<string, () => Promise<(event: h3.H3Event) => unknown>>;

const ACTORS = [
  "owner",
  "editor",
  "viewer",
  "stranger",
  "removed",
  "teamEditor",
  "teamViewer",
  "otherTeam",
  "teamRemoved",
  "anonymous",
] as const;
type Actor = (typeof ACTORS)[number];

/** The role each actor holds in the project; the others must get a 404. */
const ROLE_OF: Partial<Record<Actor, ProjectRole>> = {
  owner: "owner",
  editor: "editor",
  viewer: "viewer",
  teamEditor: "editor",
  teamViewer: "viewer",
};

type World = { cuid: string } & Record<Exclude<Actor, "anonymous">, string>;

const RECORD = process.env.ROUTE_MATRIX_RECORD;

describeIntegration("project routes: access by role", () => {
  let world: World;

  beforeAll(async () => {
    world = await withCleanDb(async () => {
      const owner = (await makeUser({ id: "ram-owner" })).id;
      const editor = (await makeUser({ id: "ram-editor" })).id;
      const viewer = (await makeUser({ id: "ram-viewer" })).id;
      const stranger = (await makeUser({ id: "ram-stranger" })).id;
      const removed = (await makeUser({ id: "ram-removed" })).id;
      // The member and AI visibility routes answer 404 while their switch is
      // off; the matrix asks what the roles may do once it is on.
      await updateInstanceSettings(owner, {
        "teams.enabled": true,
        "aiVisibility.access": "everyone",
      });
      const project = await makeProject({ userId: owner, cuid: "ram-project" });
      for (const [userId, role] of [
        [editor, "editor"],
        [viewer, "viewer"],
        [removed, "viewer"],
      ] as const) {
        await makeProjectMember({ projectId: project.id, userId, role });
      }
      await db
        .delete(projectMembers)
        .where(
          and(
            eq(projectMembers.projectId, project.id),
            eq(projectMembers.userId, removed),
          ),
        );

      const teamEditor = (await makeUser({ id: "ram-team-editor" })).id;
      const teamViewer = (await makeUser({ id: "ram-team-viewer" })).id;
      const otherTeam = (await makeUser({ id: "ram-other-team" })).id;
      const teamRemoved = (await makeUser({ id: "ram-team-removed" })).id;
      const team = await makeTeam({ userId: owner, projectIds: [project.id] });
      for (const [userId, role] of [
        [teamEditor, "editor"],
        [teamViewer, "viewer"],
        [teamRemoved, "editor"],
      ] as const) {
        await makeTeamMember({ teamId: team.id, userId, role });
      }
      await db.delete(teamMembers).where(eq(teamMembers.userId, teamRemoved));
      const foreign = await makeProject({ userId: stranger });
      const foreignTeam = await makeTeam({
        userId: stranger,
        projectIds: [foreign.id],
      });
      await makeTeamMember({
        teamId: foreignTeam.id,
        userId: otherTeam,
        role: "editor",
      });
      return {
        cuid: project.cuid,
        owner,
        editor,
        viewer,
        stranger,
        removed,
        teamEditor,
        teamViewer,
        otherTeam,
        teamRemoved,
      };
    });
  });

  function request(
    method: string,
    file: string,
    probe: {
      params?: Record<string, string>;
      query?: Record<string, string>;
      body?: unknown;
    } = {},
  ) {
    const params: Record<string, string> = {};
    for (const [, name] of file.matchAll(/\[([^\]]+)\]/g)) {
      params[name!] = name === "cuid" ? world.cuid : "x";
    }
    return {
      method,
      params: { ...params, ...probe.params },
      query: probe.query ?? {},
      ...(method === "GET" || method === "DELETE"
        ? {}
        : { body: probe.body ?? {} }),
    };
  }

  async function callAs(
    actor: Actor,
    handler: (event: h3.H3Event) => unknown,
    options: ReturnType<typeof request>,
  ) {
    await mockSession(actor === "anonymous" ? null : world[actor]);
    door.calls.length = 0;
    let statusCode: number | undefined;
    let message: string | undefined;
    try {
      await callEndpoint(handler as never, options);
    } catch (error) {
      const failure = error as {
        statusCode?: number;
        statusMessage?: string;
        message?: string;
      };
      statusCode = failure.statusCode;
      message = failure.statusMessage ?? failure.message;
    }
    const calls = [...door.calls] as DoorCall[];
    // A route that fans out (`Promise.all`) leaves its other branches running
    // after the first door answered. Let them land before the next actor's
    // call clears the list, or they would show up as that actor's calls.
    await new Promise((resolve) => setTimeout(resolve, 30));
    return { statusCode, message, calls };
  }

  const recorded: Record<string, unknown> = {};

  for (const [file, load] of Object.entries(files).sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const key = routeKeyFromFile(file);
    const method = key.split(" ")[0]!;
    const entry = ROUTE_CAPABILITIES[key];

    it(key, async () => {
      const handler = await load();
      const options = request(method, file, ROUTE_PROBES[key]);

      if (RECORD) {
        const owner = await callAs("owner", handler, options);
        recorded[key] = {
          first: owner.calls[0] ?? null,
          status: owner.statusCode ?? null,
          message: owner.message ?? null,
        };
        return;
      }

      expect(
        entry,
        `${key} has no entry in server/test/route-capabilities.ts`,
      ).toBeDefined();
      if (entry!.capability === "none") return;
      const capability = entry!.capability;

      for (const actor of ACTORS) {
        const result = await callAs(actor, handler, options);
        const label = `${key} as ${actor}`;
        if (actor === "anonymous") {
          expect(result.statusCode, label).toBe(401);
          expect(result.calls, label).toEqual([]);
          continue;
        }
        const first = result.calls[0];
        expect(
          first,
          `${label}: the route never reached a project door`,
        ).toBeDefined();
        expect(first!.capability, label).toBe(capability);
        const role = ROLE_OF[actor];
        if (!role) {
          expect(first!.outcome, label).toBe("404");
          expect(result.statusCode, label).toBe(404);
          continue;
        }
        const allowed = roleHasCapability(role, capability);
        expect(first!.outcome, label).toBe(allowed ? "granted" : "403");
        if (!allowed) expect(result.statusCode, label).toBe(403);
      }
    });
  }

  if (RECORD) {
    it("writes the recording", () => {
      writeFileSync(RECORD, JSON.stringify(recorded, null, 1));
    });
  }
});
