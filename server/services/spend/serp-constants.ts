/** Task-level retries for a partial/failed/empty measurement (spec: 2). */
export const SERP_MEASUREMENT_MAX_RETRIES = (() => {
  const value = Number(process.env.SERP_MEASUREMENT_MAX_RETRIES);
  return Number.isInteger(value) && value >= 0 ? value : 2;
})();
