import type { H3Event } from "h3";

import * as projectRepo from "#server/repositories/project.repo";
import * as unsafeProjectRepo from "#server/repositories/project-unsafe.repo";
import { isSystemContext } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { auth } from "#server/utils/auth";

import type { Actor, SystemContext } from "#server/services/context";

/**
 * The single ownership check for project-scoped services. For a user actor
 * (a userId string), because userId is a required parameter, forgetting the
 * check is a type error at the call site rather than a silent data leak.
 *
 * For a system actor (`asSystem(...)`, see server/services/context.ts —
 * BullMQ workers and other unauthenticated call paths), the project is
 * resolved by cuid alone, with no ownership check: there is no user to check
 * ownership against. It still 404s when the project genuinely does not
 * exist.
 *
 * Not-found and not-owned both raise 404 so the API does not disclose which
 * project cuids exist.
 */
export async function requireOwnedProject(
  actor: Actor,
  projectCuid: string,
): Promise<projectRepo.ProjectRow> {
  const project = isSystemContext(actor)
    ? await unsafeProjectRepo.findByCuidUnsafeNoOwnershipCheck(projectCuid)
    : await projectRepo.findByCuidAndUser(projectCuid, actor);
  if (!project) throw new ServiceError(404, "Project not found");
  return project;
}

/**
 * Ownership-scoped project lookup that returns `null` instead of throwing on
 * not-found/not-owned, for call sites that pre-date `ServiceError` and expect
 * a nullable result rather than a 404 throw (e.g. the MCP annotation
 * adapters, which use `null` to signal "nothing to do" rather than raising).
 */
export async function findOwnedProjectOrNull(
  actor: Actor,
  projectCuid: string,
): Promise<projectRepo.ProjectRow | null> {
  try {
    return await requireOwnedProject(actor, projectCuid);
  } catch (error) {
    if (error instanceof ServiceError && error.statusCode === 404) {
      return null;
    }
    throw error;
  }
}

/**
 * Resolve a project by internal numeric id for a system caller — workers,
 * whose BullMQ payloads carry `projectId` rather than the cuid the HTTP
 * surface uses.
 *
 * The parameter is `SystemContext`, not `Actor`, so this cannot be called
 * without writing `asSystem(...)` at the call site and `rg "asSystem\("`
 * stays a complete inventory of every ownership bypass.
 *
 * Returns null rather than throwing, because the worker processors that need
 * this each raise their own error with their own message, and those messages
 * are pinned by characterization tests. A throwing variant would change them.
 */
export async function findProjectByIdAsSystem(
  _system: SystemContext,
  projectId: number,
): Promise<projectRepo.ProjectRow | null> {
  return unsafeProjectRepo.findByIdUnsafeNoOwnershipCheck(projectId);
}

/**
 * Event-based ownership resolution for API adapters, relocated from
 * server/utils/keyword-groups.ts's `resolveOwnedProject` — one of the four
 * "half-finished migration front" files sub-project 4 left in place because
 * adapters still imported it directly. Persistence now goes through
 * `projectRepo.findByCuidAndUser` instead of a raw `db.select(...)`.
 *
 * Deliberately raises bare `createError({ statusCode })` (no message, no
 * `ServiceError`) rather than delegating to `requireOwnedProject` above:
 * this preserves the exact 401/404 response shape the four call sites
 * (groups/index.get, groups/suggestions.get, page-groups/index.get,
 * page-groups/[groupId].get) already characterize. It is the one service
 * function in this file that takes an `H3Event` rather than an already
 * -extracted userId/cuid — kept that way so the four call sites don't have
 * to duplicate the session + router-param extraction that used to live
 * here.
 */
export async function resolveOwnedProject(
  event: H3Event,
): Promise<{ project: projectRepo.ProjectRow; userId: string }> {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const cuid = getRouterParam(event, "cuid");
  if (!cuid) throw createError({ statusCode: 404 });

  const project = await projectRepo.findByCuidAndUser(cuid, session.user.id);
  if (!project) throw createError({ statusCode: 404 });

  return { project, userId: session.user.id };
}
