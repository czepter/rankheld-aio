/**
 * GET /api/user/usage (optionally narrowed by `?team=<teamCuid>`), counted over
 * all of the user's owned properties or one team's properties.
 */
export type UserUsageResponse = {
  /** Active trackings; one text on two devices counts twice. */
  trackedKeywords: number;
  /** All known pages, unreachable ones included. */
  pages: number;
};
