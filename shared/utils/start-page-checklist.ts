/**
 * Points about the start page only a person can judge (RANKH-90). They are a
 * memory aid: nothing counts them in a traffic light or raises an alarm.
 */
export const START_PAGE_ITEMS = [
  "strong_images",
  "clear_offer",
  "about_with_photo",
] as const;
export type StartPageItem = (typeof START_PAGE_ITEMS)[number];

export type StartPageChecklist = {
  items: { id: StartPageItem; checked: boolean }[];
};
