/**
 * GET /api/user/notifications: conditions that are stored today, over all of
 * the user's properties. Event texts and internal ids are never sent.
 */
export type UserNotification = {
  kind: "reauth" | "sync-error" | "serp-failed";
  project: { id: string; name: string };
  /** "reauth": since when. Events: the newest one. ISO. */
  at: string;
  /** How many events the entry stands for; null for "reauth". */
  count: number | null;
};

export type UserNotificationsResponse = {
  items: UserNotification[];
  /** Older event entries were left out. */
  more: boolean;
};
