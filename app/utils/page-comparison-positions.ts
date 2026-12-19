/* The "Position" chart: the weekly rank of the compared pages. */
import type { ComparisonPositionHistoryDto } from "~~/shared/types/page-comparison";

import { COLUMN_COLOR } from "~~/shared/utils/page-comparison-columns";
import type { RhSeriesColor } from "./rh-chart";

export type RhLineSeries = {
  key: string;
  name: string;
  color: RhSeriesColor;
  points: { date: string; value: number | null }[];
};

export type WeeklyPositions = {
  startDate: string;
  endDate: string;
  series: RhLineSeries[];
  /** Read out in place of the drawing: "du 19, mitbewerber-a.de 1". */
  summary: string;
};

/**
 * The weekly Mondays are drawn as they are: the chart places points by date,
 * and a week without a rank leaves a gap in the line. Daily steps would draw
 * stairs instead of lines.
 */
export function weeklyPositionSeries(
  history: ComparisonPositionHistoryDto,
  pages: { slot: number; domain: string }[],
  youLabel: string,
): WeeklyPositions {
  const { weeks } = history;
  const series: RhLineSeries[] = history.series.map((entry) => ({
    key: `slot-${entry.slot}`,
    name:
      entry.slot === 0
        ? youLabel
        : (pages.find((page) => page.slot === entry.slot)?.domain ??
          `#${entry.slot}`),
    color: COLUMN_COLOR[entry.slot] ?? "grey",
    points: weeks.flatMap((date, index) => {
      const value = entry.ranks[index] ?? null;
      return value === null ? [] : [{ date, value }];
    }),
  }));
  return {
    startDate: weeks[0] ?? "",
    endDate: weeks.at(-1) ?? "",
    series,
    summary: series
      .flatMap((line) => {
        const last = line.points.at(-1);
        return last ? [`${line.name} ${last.value}`] : [];
      })
      .join(", "),
  };
}
