export type ProjectPerformanceKpiTotals = {
  totalClicks: number;
  totalImpressions: number;
  avgCtr: number;
  avgPosition: number;
};

export type ProjectPerformanceKpiDeltas = {
  clicksDeltaPercent: number | null;
  impressionsDeltaPercent: number | null;
  ctrDeltaPoints: number | null;
  positionDelta: number | null;
};

function roundToOneDecimal(value: number) {
  return Math.round(value * 10) / 10;
}

function percentageDelta(current: number, previous: number) {
  if (previous <= 0) return null;
  return roundToOneDecimal(((current - previous) / previous) * 100);
}

export function calculateProjectPerformanceKpiDeltas(
  current: ProjectPerformanceKpiTotals,
  previous: ProjectPerformanceKpiTotals,
): ProjectPerformanceKpiDeltas {
  return {
    clicksDeltaPercent: percentageDelta(
      current.totalClicks,
      previous.totalClicks,
    ),
    impressionsDeltaPercent: percentageDelta(
      current.totalImpressions,
      previous.totalImpressions,
    ),
    ctrDeltaPoints:
      previous.totalImpressions > 0
        ? roundToOneDecimal((current.avgCtr - previous.avgCtr) * 100)
        : null,
    positionDelta:
      previous.avgPosition > 0
        ? roundToOneDecimal(current.avgPosition - previous.avgPosition)
        : null,
  };
}
