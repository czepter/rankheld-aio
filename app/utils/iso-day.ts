/* Calendar days as `YYYY-MM-DD`, computed in UTC like the server's. */

export const toIsoDay = (date: Date) => date.toISOString().slice(0, 10);

export const shiftIsoDay = (isoDay: string, days: number) => {
  const date = new Date(`${isoDay}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return toIsoDay(date);
};
