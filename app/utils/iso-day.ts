/* Calendar days as `YYYY-MM-DD`, computed in UTC like the server's. */

export const toIsoDay = (date: Date) => date.toISOString().slice(0, 10);

export const shiftIsoDay = (isoDay: string, days: number) => {
  const date = new Date(`${isoDay}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return toIsoDay(date);
};

/** The equal-length period that ends the day before `startDate`; the server's `compare=previous`. */
export const previousIsoWindow = (startDate: string, endDate: string) => {
  const days =
    Math.round(
      (Date.parse(`${endDate}T00:00:00Z`) -
        Date.parse(`${startDate}T00:00:00Z`)) /
        86_400_000,
    ) + 1;
  return {
    startDate: shiftIsoDay(startDate, -days),
    endDate: shiftIsoDay(startDate, -1),
  };
};
