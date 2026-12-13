import type { TrackedDevice } from "#server/services/performance/serp-tracking-helpers";

/** A tracked keyword on one device, as the SERP listing builds it. */
export const tracked = (
  keyword: string,
  device: "desktop" | "mobile",
  position: number | null,
  extra: Partial<TrackedDevice> = {},
): TrackedDevice => ({
  id: `${keyword}-${device}`,
  keyword,
  device,
  locationCode: 2276,
  locationName: "Jena",
  languageCode: "de",
  position,
  previousPosition: position === null ? null : position + 1,
  change: position === null ? null : 1,
  pending: position === null,
  searchVolume: 880,
  rankingUrl: position === null ? null : "https://x.test/a",
  rankingPage: null,
  fetchFrequency: "high",
  lastMeasuredAt: position === null ? null : "2026-12-10T05:00:00.000Z",
  groupId: null,
  groupName: null,
  active: true,
  ...extra,
});
