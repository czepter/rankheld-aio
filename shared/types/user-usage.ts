/** GET /api/user/usage, counted over all of the user's properties. */
export type UserUsageResponse = {
  /** Active trackings; one text on two devices counts twice. */
  trackedKeywords: number;
  /** All known pages, unreachable ones included. */
  pages: number;
};
