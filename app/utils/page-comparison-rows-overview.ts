/* The rows of the first sections of the comparison: score, biggest gaps,
   search result, content and headings. Each builder returns plain rows; the
   section components draw them. */
import {
  SCORE_AREA_KEYS,
  type MatchLevel,
  type PageComparisonDto,
  type PageComparisonPageDto,
  type ScoreAreaKey,
} from "~~/shared/types/page-comparison";
import { matchWords, wordMatches } from "~~/shared/utils/target-match";
import {
  matchLevel,
  urlMatchLevel,
} from "~~/shared/utils/page-comparison-match";

import type { Translate } from "./page-comparison-columns";
import {
  formatGapValue,
  gapAreaTitleKey,
  gapTitleKey,
} from "./page-comparison-gaps";
import { formatCount } from "./detail-format";
import { formatDensity, formatPaa } from "./page-comparison-format";
import {
  barCell,
  naCell,
  textCell,
  yesNoCell,
  type Cell,
  type CellTone,
  type CompareRow,
} from "./page-comparison-rows";
import { cellTone } from "./page-comparison-standing-view";

const NS = "pageComparison.";

type Make = (page: PageComparisonPageDto, tone: CellTone) => Cell | null;

/**
 * One row from a cell maker. A page the maker has nothing for gets a dash;
 * `key` is the standing key that decides bold and red.
 */
function row(
  cmp: PageComparisonDto,
  rowKey: string,
  label: string,
  make: Make,
  extra: {
    standing?: string | null;
    sub?: string;
    rowKind?: CompareRow["rowKind"];
  } = {},
): CompareRow {
  const standing = extra.standing === undefined ? rowKey : extra.standing;
  return {
    key: rowKey,
    label,
    sub: extra.sub,
    rowKind: extra.rowKind,
    cells: cmp.pages.map((page) => {
      const tone =
        standing === null
          ? { best: false, bad: false }
          : cellTone({ cmp, key: standing, slot: page.slot });
      return make(page, tone) ?? naCell(page.slot);
    }),
  };
}

/** A match level as the tick or cross with its word. */
const matchCell = (
  slot: number,
  level: MatchLevel | null,
  t: Translate,
  tone: CellTone,
): Cell | null =>
  level === null
    ? null
    : yesNoCell(slot, level !== "none", t(`${NS}match.${level}`), tone);

const yesNo = (slot: number, value: boolean, t: Translate, tone: CellTone) =>
  yesNoCell(slot, value, t(`${NS}${value ? "yes" : "no"}`), tone);

const codePoints = (value: string) => [...value].length;

/* ---- Suchergebnis ---- */

export function buildSearchRows(
  cmp: PageComparisonDto,
  t: Translate,
  locale = "de",
): CompareRow[] {
  const { keyword } = cmp;
  const chars = (n: number) =>
    t(`${NS}search.chars`, { n: formatCount(n, locale) });
  return [
    row(
      cmp,
      "title",
      t(`${NS}search.title`),
      (page, tone) => {
        const shown = page.signals
          ? page.signals.search.title
          : page.serp?.title;
        if (shown === null || shown === undefined) return null;
        if (shown === "") {
          return yesNoCell(page.slot, false, t(`${NS}none.masculine`), tone);
        }
        const length = page.signals
          ? page.signals.search.titleLength
          : codePoints(shown);
        return { ...textCell(page.slot, shown, tone), sub: chars(length) };
      },
      { standing: null },
    ),
    row(cmp, "titleMatch", t(`${NS}search.titleKeyword`), (page, tone) =>
      matchCell(
        page.slot,
        page.signals
          ? page.signals.search.titleMatch
          : matchLevel(page.serp?.title, keyword),
        t,
        tone,
      ),
    ),
    row(
      cmp,
      "hasMetaDescription",
      t(`${NS}search.description`),
      (page, tone) => {
        const length = page.signals
          ? page.signals.search.metaDescriptionLength
          : typeof page.serp?.description === "string"
            ? codePoints(page.serp.description)
            : null;
        if (length === null) return null;
        return length === 0
          ? yesNoCell(page.slot, false, t(`${NS}none.feminine`), tone)
          : textCell(page.slot, chars(length), tone);
      },
    ),
    row(cmp, "urlMatch", t(`${NS}search.urlKeyword`), (page, tone) =>
      matchCell(
        page.slot,
        page.signals
          ? page.signals.search.urlMatch
          : urlMatchLevel(page.url, keyword),
        t,
        tone,
      ),
    ),
    row(cmp, "citedInAiOverview", t(`${NS}search.aiCited`), (page, tone) =>
      page.serp ? yesNo(page.slot, page.serp.citedInAiOverview, t, tone) : null,
    ),
    row(cmp, "isFeaturedSnippet", t(`${NS}search.featured`), (page, tone) =>
      page.serp ? yesNo(page.slot, page.serp.isFeaturedSnippet, t, tone) : null,
    ),
    row(cmp, "indexable", t(`${NS}search.indexable`), (page, tone) =>
      page.signals
        ? yesNo(page.slot, page.signals.search.indexable, t, tone)
        : null,
    ),
  ];
}

/* ---- Inhalt ---- */

export function buildContentRows(
  cmp: PageComparisonDto,
  t: Translate,
  locale = "de",
): CompareRow[] {
  const count = (
    key: string,
    label: string,
    read: (
      c: NonNullable<PageComparisonPageDto["signals"]>["content"],
    ) => number,
  ) =>
    row(cmp, key, label, (page, tone) =>
      page.signals
        ? textCell(
            page.slot,
            formatCount(read(page.signals.content), locale),
            tone,
          )
        : null,
    );
  return [
    count("mainWordCount", t(`${NS}content.words`), (c) => c.mainWordCount),
    count("keywordHits", t(`${NS}content.hits`), (c) => c.keywordHits),
    row(
      cmp,
      "keywordDensityInRange",
      t(`${NS}content.density`),
      (page, tone) =>
        page.signals
          ? textCell(
              page.slot,
              formatDensity(page.signals.content.keywordDensity, locale),
              tone,
            )
          : null,
    ),
    row(cmp, "keywordInH1", t(`${NS}content.inH1`), (page, tone) =>
      page.signals
        ? matchCell(page.slot, page.signals.content.keywordInH1, t, tone)
        : null,
    ),
    row(
      cmp,
      "keywordInFirst100Words",
      t(`${NS}content.first100`),
      (page, tone) =>
        page.signals
          ? yesNo(
              page.slot,
              page.signals.content.keywordInFirst100Words,
              t,
              tone,
            )
          : null,
    ),
    count("images", t(`${NS}content.images`), (c) => c.images),
    count(
      "imagesMissingAlt",
      t(`${NS}content.imagesNoAlt`),
      (c) => c.imagesMissingAlt,
    ),
    count("videos", t(`${NS}content.videos`), (c) => c.videos),
    row(cmp, "questionsAnswered", t(`${NS}content.questions`), (page, tone) => {
      if (!page.signals) return null;
      const n = page.signals.content.questionsAnswered;
      return n === 0
        ? yesNoCell(page.slot, false, t(`${NS}none.feminine`), tone)
        : textCell(page.slot, formatCount(n, locale), tone);
    }),
    row(cmp, "paaMatched", t(`${NS}content.paa`), (page, tone) =>
      page.signals
        ? textCell(page.slot, formatPaa(page.signals.content.paa, t), tone)
        : null,
    ),
    row(cmp, "listsTables", t(`${NS}content.listsTables`), (page, tone) =>
      page.signals
        ? textCell(
            page.slot,
            formatCount(
              page.signals.content.lists + page.signals.content.tables,
              locale,
            ),
            tone,
          )
        : null,
    ),
  ];
}

/* ---- Überschriften ---- */

export function buildHeadingRows(
  cmp: PageComparisonDto,
  t: Translate,
  locale = "de",
): CompareRow[] {
  const level = (key: "h1" | "h2" | "h3") =>
    row(
      cmp,
      key,
      t(`${NS}headings.${key}`),
      (page, tone) =>
        page.signals
          ? textCell(
              page.slot,
              formatCount(page.signals.headings[key], locale),
              tone,
            )
          : null,
      { standing: key === "h1" ? null : key },
    );
  return [level("h1"), level("h2"), level("h3")];
}

/* ---- Score ---- */

export function buildScoreRows(
  cmp: PageComparisonDto,
  t: Translate,
): CompareRow[] {
  return SCORE_AREA_KEYS.map((area: ScoreAreaKey) => {
    const areas = cmp.pages.map((page) =>
      page.score?.areas.find((entry) => entry.key === area),
    );
    const max = areas.find((entry) => entry)?.max ?? 0;
    return {
      key: `score.${area}`,
      label: t(gapAreaTitleKey(area)),
      sub: t(`${NS}areaMax`, { n: max }),
      rowKind: "bar" as const,
      cells: cmp.pages.map((page, index) => {
        const points = areas[index]?.points ?? null;
        if (points === null) return naCell(page.slot);
        const pct = max > 0 ? Math.min(100, (points / max) * 100) : 0;
        return barCell(
          page.slot,
          String(points),
          pct,
          cellTone({ cmp, key: `score.${area}`, slot: page.slot }),
        );
      }),
    };
  });
}

/* ---- Größte Abstände ---- */

export function buildGapRows(
  cmp: PageComparisonDto,
  t: Translate,
  locale = "de",
): CompareRow[] {
  return cmp.derived.gaps.map((gap) => ({
    key: gap.key,
    label: t(gapTitleKey(gap.key)),
    sub: t(gapAreaTitleKey(gap.area)),
    cells: cmp.pages.map((page) => {
      const value = gap.values[page.slot];
      if (value === null || value === undefined) return naCell(page.slot);
      return textCell(page.slot, formatGapValue(gap.key, value, t, locale), {
        best: false,
        bad: page.slot === 0 && gap.ownWorseThanBoth,
      });
    }),
  }));
}

/* ---- Gliederung ---- */

/** Entries of one outline that are shown before "+ n weitere". */
export const OUTLINE_LIMIT = 10;

export type MarkedPart = { text: string; marked: boolean };

/**
 * A heading cut into words and the text between them. A word is marked when
 * it names a word of the keyword, with the same fuzziness as the rest of the
 * comparison.
 */
export function markWords(text: string, keyword: string): MarkedPart[] {
  const wanted = matchWords(keyword);
  return text
    .split(/([\p{L}\p{N}]+)/u)
    .filter((part) => part !== "")
    .map((part) => {
      const [word] = matchWords(part);
      const isWord = /^[\p{L}\p{N}]+$/u.test(part);
      return {
        text: part,
        marked:
          isWord &&
          word !== undefined &&
          wanted.some((target) => wordMatches(word, target)),
      };
    });
}
