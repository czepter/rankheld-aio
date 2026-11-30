/* What the keyword group and the page group pages have in common. */
import { formatAveragePosition, formatCount } from "./detail-format";
import { formatCountDelta, formatPositionDelta } from "./rh-delta";
import type { RhFact } from "./rh-types";

type Coverage = {
  pageCount: number;
  pageCountDelta: number;
  bestPosition: number | null;
  bestPositionDelta: number;
  top3Count: number;
  top3CountDelta: number;
  top10Count: number;
  top10CountDelta: number;
};

type Translate = (
  key: string,
  params?: Record<string, unknown>,
  plural?: number,
) => string;

/** The coverage numbers and their changes, as rail facts. */
export function groupCoverageFacts(t: Translate, coverage: Coverage): RhFact[] {
  const fact = (key: string, value: string, change: string) => ({
    key,
    label: t(`detail.group.facts.${key}`),
    value: `${value} (${change})`,
  });
  const facts = [
    fact(
      "pages",
      formatCount(coverage.pageCount),
      formatCountDelta(coverage.pageCountDelta),
    ),
  ];
  if (coverage.bestPosition !== null) {
    facts.push(
      fact(
        "bestPosition",
        formatAveragePosition(coverage.bestPosition),
        formatPositionDelta(t, coverage.bestPositionDelta),
      ),
    );
  }
  facts.push(
    fact(
      "top3",
      formatCount(coverage.top3Count),
      formatCountDelta(coverage.top3CountDelta),
    ),
    fact(
      "top10",
      formatCount(coverage.top10Count),
      formatCountDelta(coverage.top10CountDelta),
    ),
  );
  return facts;
}

/** The i18n key for a failed save of a group's name and rules. */
export function groupSaveErrorKey(error: unknown) {
  const failure = error as {
    statusCode?: number;
    statusMessage?: string;
    data?: { statusMessage?: string; message?: string };
  } | null;
  const message =
    failure?.data?.statusMessage ??
    failure?.data?.message ??
    failure?.statusMessage;
  return message === "Gruppenname bereits vergeben" ||
    failure?.statusCode === 409
    ? "detail.group.duplicateName"
    : "detail.group.saveError";
}
