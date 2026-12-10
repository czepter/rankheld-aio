import type { RhKpiItem } from "~/utils/rh-types";

/** Ties each tile to the chart metric of the same key; tiles without one stay
 *  static. Pages keep their tile keys equal to their chart metric keys. */
export function linkKpisToChart(
  items: readonly RhKpiItem[],
  chartKeys: readonly string[],
): RhKpiItem[] {
  const keys = new Set(chartKeys);
  return items.map((item) =>
    keys.has(item.key) ? { ...item, metric: item.key } : item,
  );
}

/** True while some chart metric has no tile that selects it. Only then the
 *  chart keeps its own switch; otherwise the tiles are the switch. */
export function chartNeedsMetricSwitch(
  chartKeys: readonly string[],
  items: readonly RhKpiItem[],
): boolean {
  const reachable = new Set(items.map((item) => item.metric));
  return chartKeys.some((key) => !reachable.has(key));
}

/** The classes of a tile that can be picked; plain tiles get none. The
 *  marker sits on the label (`RhKpiPick`): a strip cell has only 2px of
 *  padding, so a bar or a fill on the cell would touch its text. */
export function kpiPickClass(selectable: boolean): string {
  return selectable ? "group relative" : "";
}
