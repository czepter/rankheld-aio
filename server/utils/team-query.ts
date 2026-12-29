import { createError, getQuery, type H3Event } from "h3";

/**
 * Maximum length accepted for a `?team=` query parameter. Cuid2 ids are 24
 * characters; 64 leaves headroom for readable fixtures while bounding input.
 */
export const TEAM_CUID_MAX_LENGTH = 64;

const TEAM_CUID_RE = /^[A-Za-z0-9_-]+$/;

/**
 * Parses and validates an optional `?team=` query parameter on an API route.
 *
 * Returns `undefined` when no `team` parameter is present. Rejects empty,
 * whitespace, malformed, overlong, repeated (`?team=a&team=b`), or bracketed
 * array/object (`?team[]=a`, `?team[x]=1`) parameters with 400 so they never
 * fall through as unscoped reads or reach the database lookup as 404.
 */
export function parseTeamQuery(event: H3Event): string | undefined {
  const query = getQuery(event) as Record<string, unknown>;

  for (const key of Object.keys(query)) {
    if (key.startsWith("team[")) {
      throw createError({
        statusCode: 400,
        statusMessage: "Invalid team parameter",
      });
    }
  }

  if (!Object.prototype.hasOwnProperty.call(query, "team")) {
    return undefined;
  }

  const rawTeam = query.team;
  if (
    typeof rawTeam !== "string" ||
    rawTeam.length === 0 ||
    rawTeam.length > TEAM_CUID_MAX_LENGTH ||
    !TEAM_CUID_RE.test(rawTeam)
  ) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid team parameter",
    });
  }

  return rawTeam;
}
