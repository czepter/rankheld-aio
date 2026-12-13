/** Whether an ISO day lies inside the period. */
export function addedInPeriod(
  addedOn: string | null,
  period: { startDate: string; endDate: string },
): boolean {
  return (
    addedOn !== null && addedOn >= period.startDate && addedOn <= period.endDate
  );
}
