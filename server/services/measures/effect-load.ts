import {
  loadProjectPropertyIds,
  loadPropertyClicksByDay,
  loadTimelineDailyRows,
} from "#server/services/annotations/reads";
import type { AnnotationTimelineDailyRow } from "#server/services/annotations/types";
import {
  isoDay,
  maxIsoDate,
  minIsoDate,
  shiftIsoDate,
} from "#server/services/annotations/window";
import {
  computeMeasureEffect,
  effectBasis,
  WINDOW_DAYS,
} from "#server/services/measures/effect";
import {
  MEASURE_MIN_DONE_ON,
  type MeasureEffect,
} from "~~/shared/types/measures";
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";

type Rows = readonly AnnotationTimelineDailyRow[];

export type EffectItem = {
  id: string;
  doneOn: string;
  keywords: readonly string[];
  pages: readonly string[];
};

/** The normalised form too: Search Console stores queries in lower case. */
const keywordTargets = (keywords: readonly string[]) =>
  new Set(
    keywords.flatMap((text) => [text, normalizeProjectKeywordQuery(text)]),
  );

function groupByTarget(rows: Rows) {
  const byTarget = new Map<string, AnnotationTimelineDailyRow[]>();
  for (const row of rows) {
    const list = byTarget.get(row.target) ?? [];
    list.push(row);
    byTarget.set(row.target, list);
  }
  return byTarget;
}

const rowsOf = (
  byTarget: ReadonlyMap<string, AnnotationTimelineDailyRow[]>,
  targets: ReadonlySet<string>,
) => [...targets].flatMap((target) => byTarget.get(target) ?? []);

/**
 * The effect of every given measure (all of them done), by id. One query per
 * kind of target for all measures together; a measure with neither keyword
 * nor page has none.
 */
export async function loadMeasureEffects(
  projectId: number,
  items: readonly EffectItem[],
  now: Date,
): Promise<Map<string, MeasureEffect>> {
  const effects = new Map<string, MeasureEffect>();
  const linked = items.filter((item) => effectBasis(item) !== null);
  if (linked.length === 0) return effects;

  const propertyIds = await loadProjectPropertyIds(projectId);
  const today = isoDay(now);
  /* An MCP client can write any day; Postgres refuses a date before year 1. */
  const startDate = maxIsoDate(
    linked
      .map((item) => shiftIsoDate(item.doneOn, -WINDOW_DAYS))
      .reduce(minIsoDate),
    MEASURE_MIN_DONE_ON,
  );
  const endDate = minIsoDate(
    linked
      .map((item) => shiftIsoDate(item.doneOn, WINDOW_DAYS))
      .reduce(maxIsoDate),
    today,
  );

  const propertyClicks =
    propertyIds.length === 0
      ? null
      : await loadPropertyClicksByDay({ propertyIds, startDate, today });

  const allKeywords = new Set(
    linked.flatMap((item) => [...keywordTargets(item.keywords)]),
  );
  const allPages = new Set(linked.flatMap((item) => [...item.pages]));
  const rowsOfType = (targetType: "keyword" | "page", targets: Set<string>) =>
    propertyClicks
      ? loadTimelineDailyRows({
          propertyIds,
          startDate,
          endDate,
          targetType,
          targets: [...targets],
        })
      : Promise.resolve([]);
  const [keywordRows, pageRows] = await Promise.all([
    rowsOfType("keyword", allKeywords),
    rowsOfType("page", allPages),
  ]);
  const keywordsByTarget = groupByTarget(keywordRows);
  const pagesByTarget = groupByTarget(pageRows);

  for (const item of linked) {
    const basis = effectBasis(item)!;
    const keywordRowsOfItem = rowsOf(
      keywordsByTarget,
      keywordTargets(item.keywords),
    );
    const pageRowsOfItem = rowsOf(pagesByTarget, new Set(item.pages));
    effects.set(
      item.id,
      computeMeasureEffect({
        doneOn: item.doneOn,
        basis,
        propertyClicks,
        clickRows: basis === "pages" ? pageRowsOfItem : keywordRowsOfItem,
        positionRows:
          item.keywords.length > 0 ? keywordRowsOfItem : pageRowsOfItem,
      }),
    );
  }

  return effects;
}
