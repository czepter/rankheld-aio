import { runSerpCatchUp } from "#server/services/serp/catch-up";

/**
 * Adapter: the hourly same-day catch-up of the daily rank checks. All logic is
 * in server/services/serp/catch-up.ts; it never throws, the next hour is its
 * retry.
 */
export async function processSerpCatchUp() {
  return runSerpCatchUp();
}
