import type { BacklinkReadRow } from "#server/repositories/page-comparison-backlink.repo";
import type { ComparisonPageRow } from "#server/repositories/page-comparison-page.repo";
import type { PageComparisonRow } from "#server/repositories/page-comparison.repo";
import type {
  BacklinkReadDto,
  ComparisonHeading,
  PageComparisonDerived,
  PageComparisonDto,
  PageComparisonListItemDto,
  PageComparisonPageDto,
  ScoreAreaKey,
} from "~~/shared/types/page-comparison";
import {
  computeBest,
  computeGaps,
  computeStandings,
  findingValue,
  type StandingInput,
} from "~~/shared/utils/page-comparison-standing";

import { missingSections } from "./analysis/missing-sections";
import {
  missingTerms,
  termRows,
  type TermList,
} from "./analysis/missing-terms";
import { LIGHTHOUSE_RUNS } from "./limits";

export const DEFAULT_TERM_LIMIT = 100;

export function backlinkReadDto(
  row: BacklinkReadRow,
  readCount: number,
  showAmounts: boolean,
): BacklinkReadDto {
  return {
    referringDomains: row.referringDomains,
    backlinks: row.backlinks,
    referringPages: row.referringPages,
    rank: row.rank,
    spamScore: row.backlinksSpamScore,
    found: row.found,
    fetchedAt: row.fetchedAt.toISOString(),
    cached: row.cached,
    costUsd: showAmounts ? row.costUsd : null,
    readCount,
  };
}

export function toListItem(
  comparison: PageComparisonRow,
  pages: readonly ComparisonPageRow[],
): PageComparisonListItemDto {
  return {
    id: comparison.cuid,
    createdAt: comparison.createdAt.toISOString(),
    finishedAt: comparison.finishedAt?.toISOString() ?? null,
    status: comparison.status,
    scoreVersion: pages[0]?.scoreVersion ?? 0,
    pages: [...pages]
      .sort((a, b) => a.slot - b.slot)
      .map((page) => ({
        slot: page.slot as 0 | 1 | 2,
        role: page.role as "own" | "rival",
        url: page.url,
        domain: page.domain,
        rank: page.rank,
        status: page.status,
        scoreTotal: page.scoreTotal,
      })),
  };
}

function pathOf(url: string): string {
  try {
    const { pathname, search } = new URL(url);
    return `${pathname}${search}`;
  } catch {
    return "/";
  }
}

function pageDto(
  page: ComparisonPageRow,
  backlinks: BacklinkReadDto | null,
): PageComparisonPageDto {
  return {
    id: page.cuid,
    slot: page.slot as 0 | 1 | 2,
    role: page.role as "own" | "rival",
    url: page.url,
    finalUrl: page.finalUrl,
    domain: page.domain,
    path: pathOf(page.finalUrl ?? page.url),
    status: page.status,
    statusReason: page.statusReason,
    httpStatus: page.httpStatus,
    rendered: page.rendered,
    lighthouseRunsDone: page.lighthouseRunsDone,
    lighthouseRunsTotal: LIGHTHOUSE_RUNS,
    serp: page.serp,
    signals: page.signals,
    lighthouse: page.lighthouse,
    score: page.score,
    backlinks,
    versions: { extraction: page.extractionVersion, score: page.scoreVersion },
  };
}

/** Pages that were read take part with their values; the others only with what the SERP said. */
function standingInput(
  page: ComparisonPageRow,
  backlinks: BacklinkReadDto | null,
): StandingInput {
  const read = page.status === "done";
  return {
    signals: read ? page.signals : null,
    lighthouse: read ? page.lighthouse : null,
    serp: page.serp,
    score: read ? page.score : null,
    backlinks,
  };
}

const termList = (page: ComparisonPageRow, kind: "words" | "pairs") => {
  const terms = page.signals?.terms;
  if (page.status !== "done" || !terms) return null;
  return {
    terms: kind === "words" ? terms.words : terms.pairs,
    total: terms.wordTotal,
    cutoff: kind === "words" ? terms.wordsCutoff : terms.pairsCutoff,
  } satisfies TermList;
};

function deriveTerms(
  pages: readonly ComparisonPageRow[],
  kind: "words" | "pairs",
  limit: number,
) {
  const lists = pages.map((page) => termList(page, kind));
  const [own, ...rivals] = lists;
  const read = rivals.filter((list): list is TermList => list !== null);
  const missing =
    own && read.length > 0 ? missingTerms(own, read) : { items: [], total: 0 };
  return { missing, rows: termRows(lists, { limit }) };
}

function derive(
  keyword: string,
  pages: readonly ComparisonPageRow[],
  inputs: StandingInput[],
  termLimit: number,
): PageComparisonDerived {
  const standings = computeStandings(inputs);
  const { best, leadCounts } = computeBest(inputs);
  const own = pages[0];
  const ownRead = own?.status === "done" && own.score !== null;

  const gaps = ownRead
    ? computeGaps(
        inputs.map((input) => ({
          score: input.score,
          value: (key: string) => findingValue(input, key),
        })),
      )
    : [];

  const outlineOf = (page: ComparisonPageRow): ComparisonHeading[] | null =>
    page.status === "done" ? (page.signals?.headings.outline ?? null) : null;
  const ownOutline = own ? outlineOf(own) : null;
  const rivalOutlines = pages.slice(1).flatMap((page) => {
    const outline = outlineOf(page);
    return outline ? [{ slot: page.slot as 1 | 2, outline }] : [];
  });
  const sections =
    ownOutline && rivalOutlines.length > 0
      ? missingSections(ownOutline, rivalOutlines, undefined, keyword)
      : [];

  const words = deriveTerms(pages, "words", termLimit);
  const pairs = deriveTerms(pages, "pairs", termLimit);

  return {
    scoreStanding: standings["score.total"] ?? null,
    standings,
    best,
    leadCounts: leadCounts as Record<ScoreAreaKey, number[]>,
    gaps,
    missingSections: sections,
    missingTerms: { words: words.missing.items, pairs: pairs.missing.items },
    missingTermCounts: {
      words: words.missing.total,
      pairs: pairs.missing.total,
    },
    terms: {
      words: words.rows.rows,
      pairs: pairs.rows.rows,
      totalTerms: { words: words.rows.total, pairs: pairs.rows.total },
    },
  };
}

export function buildPageComparisonDto(i: {
  comparison: PageComparisonRow;
  trackedKeywordCuid: string;
  pages: ComparisonPageRow[];
  reads: Map<number, BacklinkReadRow>;
  readCounts: Map<number, number>;
  showAmounts: boolean;
  termLimit?: number;
}): PageComparisonDto {
  const { comparison } = i;
  const pages = [...i.pages].sort((a, b) => a.slot - b.slot);
  const backlinksOf = (page: ComparisonPageRow) => {
    const read = i.reads.get(page.id);
    return read
      ? backlinkReadDto(read, i.readCounts.get(page.id) ?? 1, i.showAmounts)
      : null;
  };
  const backlinks = pages.map(backlinksOf);
  const inputs = pages.map((page, index) =>
    standingInput(page, backlinks[index] ?? null),
  );

  return {
    id: comparison.cuid,
    trackedKeywordId: i.trackedKeywordCuid,
    keyword: comparison.keyword,
    device: comparison.device,
    locationCode: comparison.locationCode,
    languageCode: comparison.languageCode,
    status: comparison.status,
    createdAt: comparison.createdAt.toISOString(),
    startedAt: comparison.startedAt?.toISOString() ?? null,
    finishedAt: comparison.finishedAt?.toISOString() ?? null,
    serpDate: comparison.serpDate,
    serp: comparison.serpContext
      ? {
          paaQuestions: comparison.serpContext.paaQuestions,
          features: comparison.serpContext.features,
        }
      : null,
    progress: {
      total: pages.length,
      finished: pages.filter((page) =>
        ["done", "blocked", "failed"].includes(page.status),
      ).length,
    },
    scoreVersion: pages[0]?.scoreVersion ?? 0,
    extractionVersion: pages[0]?.extractionVersion ?? 0,
    pages: pages.map((page, index) => pageDto(page, backlinks[index] ?? null)),
    derived: derive(
      comparison.keyword,
      pages,
      inputs,
      i.termLimit ?? DEFAULT_TERM_LIMIT,
    ),
  };
}
