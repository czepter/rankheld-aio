import type { H3Event } from "h3";

import * as projectRepo from "#server/repositories/project.repo";
import * as unsafeProjectRepo from "#server/repositories/project-unsafe.repo";
import { roleHasCapability } from "~~/shared/utils/project-capabilities";
import { isSystemContext } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { auth } from "#server/utils/auth";

import type { Capability } from "~~/shared/utils/project-capabilities";
import type { Actor, SystemContext } from "#server/services/context";

/**
 * The single door into a project for project-scoped services (RANKH-81).
 * Whoever asks must say what they want to do: `capability` is a required
 * argument, so a call site that forgets to decide does not compile.
 *
 * For a user actor (a userId string) one query reads the project and the
 * person's membership together (`projectRepo.findAccessByCuid`), on every
 * request and never cached, so access ends with the commit that removes a
 * member. The owner is `projects.user_id`; everyone else needs a row in
 * `project_members`, or in `team_members` of the project's team (ADR-013); of
 * the two the higher role counts. What a role may do is the table in
 * shared/utils/project-capabilities.ts.
 *
 * For a system actor (`asSystem(...)`, see server/services/context.ts —
 * BullMQ workers and other unauthenticated call paths), the project is
 * resolved by cuid alone, with no access check and no capability: there is no
 * user to check. It still 404s when the project genuinely does not exist.
 *
 * Not-found and no-access both raise 404, so the API does not disclose which
 * project cuids exist. A person who can open the project but lacks the
 * capability gets 403 `forbidden_role`.
 */
export async function requireProjectAccess(
  actor: Actor,
  projectCuid: string,
  capability: Capability,
): Promise<projectRepo.ProjectRow> {
  if (isSystemContext(actor)) {
    const project =
      await unsafeProjectRepo.findByCuidUnsafeNoOwnershipCheck(projectCuid);
    if (!project) throw new ServiceError(404, "Project not found");
    return project;
  }
  const access = await projectRepo.findAccessByCuid(projectCuid, actor);
  if (!access) throw new ServiceError(404, "Project not found");
  if (!roleHasCapability(access.role, capability)) {
    throw new ServiceError(403, "Forbidden", {
      code: "forbidden_role",
      capability,
    });
  }
  return access.project;
}

/**
 * `requireProjectAccess` that returns `null` instead of throwing on
 * not-found/no-access, for call sites that pre-date `ServiceError` and expect
 * a nullable result rather than a 404 throw (e.g. the MCP annotation
 * adapters, which use `null` to signal "nothing to do" rather than raising).
 * A missing capability is still a 403 and is thrown.
 */
export async function findProjectAccessOrNull(
  actor: Actor,
  projectCuid: string,
  capability: Capability,
): Promise<projectRepo.ProjectRow | null> {
  try {
    return await requireProjectAccess(actor, projectCuid, capability);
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
 * stays a complete inventory of every access bypass.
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
 * Event-based access resolution for API adapters: session + router param +
 * `requireProjectAccess`'s decision in one call, for the few routes that
 * resolve the project themselves.
 *
 * Deliberately raises bare `createError({ statusCode })` (no message, no
 * `ServiceError`): this preserves the exact 401/404 response shape the four
 * call sites (groups/index.get, groups/suggestions.get, page-groups/index.get,
 * page-groups/[groupId].get) already characterize. A missing capability is
 * a 403 with the same `forbidden_role` code as everywhere else. It is the one
 * function in this file that takes an `H3Event` rather than an
 * already-extracted userId/cuid — kept that way so the call sites don't have
 * to duplicate the session + router-param extraction.
 */
export async function requireProjectAccessForEvent(
  event: H3Event,
  capability: Capability,
): Promise<{ project: projectRepo.ProjectRow; userId: string }> {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const cuid = getRouterParam(event, "cuid");
  if (!cuid) throw createError({ statusCode: 404 });

  const access = await projectRepo.findAccessByCuid(cuid, session.user.id);
  if (!access) throw createError({ statusCode: 404 });
  if (!roleHasCapability(access.role, capability)) {
    throw createError({
      statusCode: 403,
      statusMessage: "Forbidden",
      data: { code: "forbidden_role", capability },
    });
  }

  return { project: access.project, userId: session.user.id };
}
