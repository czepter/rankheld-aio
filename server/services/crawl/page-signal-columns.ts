import type { PageStatusCheckUpdate } from "#server/repositories/page.repo";

import type { PageSignals } from "./extract-page-signals";

/**
 * Rendered values replace static ones where the rendered document has one. The
 * word count and hash travel together, so they always describe the same text.
 */
export function mergeRenderedSignals(
  fetched: PageSignals,
  rendered: PageSignals,
): PageSignals {
  const words = rendered.contentHash === null ? fetched : rendered;
  // The main-content values travel together as well: one document's reading.
  const main = rendered.mainContentHash === null ? fetched : rendered;
  return {
    ...rendered,
    mainWordCount: main.mainWordCount,
    mainContentHash: main.mainContentHash,
    mainInternalLinkCount: main.mainInternalLinkCount,
    frameHash: main.frameHash,
    frameInternalLinkCount: main.frameInternalLinkCount,
    title: rendered.title ?? fetched.title,
    metaDescription: rendered.metaDescription ?? fetched.metaDescription,
    canonicalHtml: rendered.canonicalHtml ?? fetched.canonicalHtml,
    metaRobots: rendered.metaRobots ?? fetched.metaRobots,
    // A `noindex` the server sent stands unless the page replaced the tag.
    noindex:
      rendered.noindex || (rendered.metaRobots === null && fetched.noindex),
    wordCount: words.wordCount,
    contentHash: words.contentHash,
    keywordHits: words.keywordHits,
  };
}

/** The columns of `pages` that hold what was read from the document. */
export function pageSignalColumns(signals: PageSignals) {
  return {
    title: signals.title,
    canonicalUrl: signals.canonicalHtml,
    metaRobots: signals.metaRobots,
    xRobotsTag: signals.xRobotsTag,
    metaDescription: signals.metaDescription,
    h1Count: signals.h1Count,
    h1Texts: signals.h1Texts,
    headingSequence: signals.headingSequence,
    wordCount: signals.wordCount,
    contentHash: signals.contentHash,
    imageCount: signals.imageCount,
    imagesMissingAlt: signals.imagesMissingAlt,
    canonicalHeader: signals.canonicalHeader,
    internalLinkCount: signals.internalLinkCount,
    externalLinkCount: signals.externalLinkCount,
    htmlTruncated: signals.truncated,
  } satisfies Partial<PageStatusCheckUpdate>;
}

/**
 * The same columns, emptied. A URL that redirects has no document of its own:
 * what the crawl reads at the end of the chain belongs to the target page.
 */
export function clearedPageSignalColumns() {
  return {
    title: null,
    canonicalUrl: null,
    metaRobots: null,
    xRobotsTag: null,
    metaDescription: null,
    h1Count: null,
    h1Texts: null,
    headingSequence: null,
    wordCount: null,
    contentHash: null,
    imageCount: null,
    imagesMissingAlt: null,
    canonicalHeader: null,
    internalLinkCount: null,
    externalLinkCount: null,
    htmlTruncated: null,
  } satisfies Record<keyof ReturnType<typeof pageSignalColumns>, null>;
}

/** What only `audit_pages` holds; the audit's checks read it. */
export function auditSignalColumns(signals: PageSignals) {
  return {
    ...pageSignalColumns(signals),
    noindex: signals.noindex,
    hasAppRoot: signals.hasAppRoot,
    scriptCount: Math.min(signals.scriptCount, 32_767),
    structuredData: signals.structuredData,
    headingOutline: signals.headingOutline,
    keywordHits: signals.keywordHits,
  };
}
