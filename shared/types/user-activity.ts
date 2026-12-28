/**
 * GET /api/user/activity (optionally narrowed by `?team=<teamCuid>`): the
 * newest events over the user's properties or one team's properties. Event
 * texts and internal ids are never sent.
 */
export type UserActivityArea = "search-console" | "serp" | "onpage";

export type UserActivityItem = {
  /** ISO. */
  at: string;
  project: { id: string; name: string };
  area: UserActivityArea;
  /** A short German phrase chosen by the server from the event type. */
  what: string;
};

export type UserActivityResponse = { items: UserActivityItem[] };
