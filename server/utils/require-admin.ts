// Throws a 401/403 createError if the request isn't an admin session.
// Returns the session payload on success so the caller can read user info.

import type { H3Event } from "h3";
import { auth } from "./auth";

export async function requireAdmin(event: H3Event) {
  const session = await auth.api.getSession({
    headers: event.headers,
  });

  if (!session?.session) {
    throw createError({
      statusCode: 401,
      statusMessage: "Unauthorized",
    });
  }

  const role = (session.user as { role?: string }).role;
  if (role !== "admin") {
    throw createError({
      statusCode: 403,
      statusMessage: "Forbidden",
    });
  }

  return session;
}
