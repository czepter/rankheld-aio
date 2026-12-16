import {
  extractPageSignals,
  type DetailCollector,
  type PageSignals,
} from "#server/services/crawl/extract-page-signals";
import { readJsonLd } from "#server/services/crawl/structured-data/extract";
import type { PageComparisonSignals } from "~~/shared/types/page-comparison";
import { PAGE_COMPARISON_SIGNALS_SCHEMA } from "~~/shared/types/page-comparison";
import { hostVariants } from "~~/shared/utils/page-comparison-url";

import { createContentCollector } from "./content-elements";
import { assessIndexability } from "./indexability";
import {
  bestMatchLevel,
  keywordDensity,
  keywordHits,
  keywordInFirstWords,
  keywordInHeading,
  matchLevel,
  urlMatchLevel,
} from "./keyword-placement";
import { matchPaaQuestions } from "./paa-match";
import { termFrequency } from "./term-frequency";
import { createTrustCollector, jsonLdTexts } from "./trust-signals";

import { EXTRACTION_VERSION as MAIN_CONTENT_VERSION } from "#server/services/crawl/main-content";

/** Bump when any comparison reader or the main-content reader changes. */
export const COMPARISON_EXTRACTION_VERSION = 1;

export type ExtractInput = {
  body: Buffer | string;
  headers: Headers;
  robotsTags?: string[];
  finalUrl: string;
  truncated: boolean;
  keyword: string;
  paaQuestions: string[];
  now: Date;
  transport: Omit<
    PageComparisonSignals["transport"],
    "finalUrl" | "truncated" | "rendered"
  >;
  rendered: boolean;
};

const RENDER_MAX_WORDS = 150;
const RENDER_MIN_SCRIPTS = 5;

export function shouldRender(base: PageSignals): boolean {
  return (
    base.hasAppRoot ||
    (base.mainWordCount < RENDER_MAX_WORDS &&
      base.scriptCount >= RENDER_MIN_SCRIPTS)
  );
}

export function preferRendered(
  staticBase: PageSignals,
  renderedBase: PageSignals,
): boolean {
  return renderedBase.mainWordCount >= staticBase.mainWordCount * 1.2 + 50;
}

export function extractComparisonSignals(input: ExtractInput): {
  signals: PageComparisonSignals | null;
  base: PageSignals;
  /** Main text of the page, for the bot-challenge wording test. */
  mainText: string;
} {
  const { keyword } = input;
  const content = createContentCollector();
  const trust = createTrustCollector(input.now);
  let contentResult: ReturnType<typeof content.result> | null = null;
  let trustResult: PageComparisonSignals["trust"] | null = null;
  let mainText = "";

  const detail: DetailCollector = {
    onElement(element, inContent) {
      content.collector.onElement(element, inContent);
      trust.collector.onElement(element, inContent);
    },
    finish(view) {
      mainText = view.mainText;
      contentResult = content.result(view);
      trustResult = trust.result(view, readJsonLd(jsonLdTexts(view)));
    },
  };

  const base = extractPageSignals({
    body: input.body,
    headers: input.headers,
    robotsTags: input.robotsTags,
    finalUrl: input.finalUrl,
    truncated: input.truncated,
    siteHosts: hostVariants(input.finalUrl),
    keyword,
    detail,
  });
  const read = contentResult as ReturnType<typeof content.result> | null;
  if (base.parseFailed || !read || !trustResult)
    return { signals: null, base, mainText };

  const title = base.title ?? "";
  const metaDescription = base.metaDescription ?? "";
  const inContent = (level: number) =>
    read.headings.filter((heading) => heading.level === level);
  const hits = keywordHits(mainText, keyword);
  const indexability = assessIndexability({
    httpStatus: input.transport.httpStatus,
    noindex: base.noindex,
    xRobotsTag: base.xRobotsTag,
    metaRobots: base.metaRobots,
    canonicalHtml: base.canonicalHtml,
    canonicalHeader: base.canonicalHeader,
    finalUrl: input.finalUrl,
  });

  const signals: PageComparisonSignals = {
    schema: PAGE_COMPARISON_SIGNALS_SCHEMA,
    mainContentVersion: MAIN_CONTENT_VERSION,
    transport: {
      ...input.transport,
      finalUrl: input.finalUrl,
      truncated: input.truncated,
      rendered: input.rendered,
    },
    search: {
      title,
      titleLength: [...title].length,
      titleMatch: matchLevel(base.title, keyword) ?? "none",
      metaDescription,
      metaDescriptionLength: [...metaDescription].length,
      urlMatch: urlMatchLevel(input.finalUrl, keyword),
      canonical: base.canonicalHtml ?? base.canonicalHeader ?? "",
      indexable: indexability.indexable,
      notIndexableReasons: indexability.reasons,
    },
    content: {
      mainWordCount: base.mainWordCount,
      keywordHits: hits,
      keywordDensity: keywordDensity(hits, keyword, base.mainWordCount),
      keywordInH1:
        keywordInHeading(
          base.h1Texts.map((text) => ({ level: 1, text })),
          keyword,
        ) ?? "none",
      keywordInFirst100Words: keywordInFirstWords(mainText, keyword),
      images: read.images,
      imagesMissingAlt: read.imagesMissingAlt,
      videos: read.videos,
      lists: read.lists,
      tables: read.tables,
      questionsAnswered: read.questionsAnswered,
      paa: matchPaaQuestions(input.paaQuestions, read.headings, keyword),
    },
    headings: {
      h1: base.h1Count,
      h2: inContent(2).length,
      h3: inContent(3).length,
      keywordInSubheadings:
        bestMatchLevel(
          [...inContent(2), ...inContent(3)].map((heading) =>
            matchLevel(heading.text, keyword),
          ),
        ) ?? "none",
      outline: base.headingOutline.map(({ level, text }) => ({
        level: level as 1 | 2 | 3,
        text,
      })),
    },
    terms: termFrequency(mainText, base.mainWordCount),
    trust: trustResult,
    links: {
      internal: base.internalLinkCount,
      external: base.externalLinkCount,
      internalInContent: base.mainInternalLinkCount,
    },
  };
  return { signals, base, mainText };
}
