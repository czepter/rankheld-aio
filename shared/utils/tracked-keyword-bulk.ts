/**
 * Maximum number of tracked keyword ids accepted by a single bulk-* request
 * (and by the matching bulk cost-estimate request). Shared between server
 * adapters and the keyword list UI so both enforce the exact same cap.
 */
export const MAX_BULK_TRACKED_KEYWORD_IDS = 200;
