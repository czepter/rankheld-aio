/* The five tiles above the list. Only "Erledigt" opens something. */
import type { RhKpiItem } from "~/utils/rh-types";

import { formatCount } from "~~/shared/utils/detail-format";
import { formatSignedPercent, type MeasureTileCounts } from "./measures";
import { DASH } from "~~/shared/utils/page-comparison-format";
import type { Translate } from "../../shared/utils/messages";

/** Key and chart metric of the tile that expands. */
export const DONE_TILE = "done";

export function measureKpis(
  t: Translate,
  counts: MeasureTileCounts,
  effect: { percent: number } | null,
  locale = "de",
  /** Without a finished measure there is nothing to open. */
  canOpen = true,
): RhKpiItem[] {
  return [
    {
      key: "planned",
      label: t("measures.status.planned"),
      value: formatCount(counts.planned, locale),
    },
    {
      key: "in_progress",
      label: t("measures.status.in_progress"),
      value: formatCount(counts.inProgress, locale),
    },
    {
      key: "suggested",
      label: t("measures.status.suggested"),
      value: formatCount(counts.suggested, locale),
    },
    {
      key: DONE_TILE,
      label: t("measures.status.done"),
      value: formatCount(counts.done, locale),
      note: t("measures.list.tiles.doneNote"),
      ...(canOpen
        ? { metric: DONE_TILE, selectLabel: t("measures.list.tiles.showDone") }
        : {}),
    },
    {
      key: "effect",
      label: t("measures.list.tiles.effect"),
      value: effect ? formatSignedPercent(effect.percent, locale) : DASH,
      note: t("measures.list.tiles.effectNote"),
    },
  ];
}
