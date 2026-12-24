// The HTTP form of `requireProjectAccess`, for the few routes that resolve the
// project themselves. An adapter, not part of the access service: it needs
// `auth`, and the worker bundles the service (better-auth refuses to start
// there without BETTER_AUTH_SECRET).

import type { H3Event } from "h3";

import { auth } from "./auth";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";

import type { Capability } from "~~/shared/utils/project-capabilities";

/**
 * Session, then the `cuid` router param, then `requireProjectAccess`: 401, 404,
 * 404/403 in that order.
 *
 * The errors are bare on purpose, not the service's own: the routes' clients
 * and characterization tests know a 404 without a message. A missing capability
 * is a 403 with the same `forbidden_role` code as everywhere else.
 */
export async function requireProjectAccessForEvent(
  event: H3Event,
  capability: Capability,
) {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const cuid = getRouterParam(event, "cuid");
  if (!cuid) throw createError({ statusCode: 404 });

  try {
    const project = await requireProjectAccess(
      session.user.id,
      cuid,
      capability,
    );
    return { project, userId: session.user.id };
  } catch (error) {
    if (!(error instanceof ServiceError)) throw error;
    if (error.statusCode === 404) throw createError({ statusCode: 404 });
    if (error.statusCode === 403) {
      throw createError({
        statusCode: 403,
        statusMessage: "Forbidden",
        data: { code: "forbidden_role", capability },
      });
    }
    throw error;
  }
}
