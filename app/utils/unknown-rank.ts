/* A list that does not count as measured (it ended before the measurement
   depth and before Platz 30, or has a hole) says nothing about a page it does
   not hold: the position is unknown, not "not ranking". */
type Translate = (key: string, params?: Record<string, unknown>) => string;

export const unknownRankLabel = (t: Translate) =>
  t("serp.keywordsPage.rank.unknown");

/** Why it is unknown, naming the depth that was checked when it is recorded. */
export const unknownRankHint = (t: Translate, checkedDepth: number | null) =>
  checkedDepth === null
    ? t("serp.keywordsPage.rank.unknownHintNoDepth")
    : t("serp.keywordsPage.rank.unknownHint", { depth: checkedDepth });

/** Label and reason in one string, for a place without a note line. */
export const unknownRankText = (t: Translate, checkedDepth: number | null) =>
  `${unknownRankLabel(t)} (${unknownRankHint(t, checkedDepth)})`;
