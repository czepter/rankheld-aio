// The one place HTML is read for page signals. The page check and the audit
// crawler both call it, so they cannot disagree about a page.

import { createHash } from "node:crypto";
import { parse, type DefaultTreeAdapterTypes } from "parse5";

import {
  attr,
  collapse,
  INLINE,
  isElement,
  NOT_VISIBLE,
  UNCOLLAPSED,
  walk,
  type Element,
  type Node,
} from "./html-tree";
import { EXTRACTION_VERSION, extractMainContent } from "./main-content";
import { summarizeStructuredData } from "./structured-data/validate";

import type { StructuredDataSummary } from "~~/shared/types/structured-data";
import { countPhrase, matchWords } from "~~/shared/utils/target-match";

const HTML_NS = "http://www.w3.org/1999/xhtml";

const TITLE_MAX = 512;
const DESCRIPTION_MAX = 1024;
const H1_MAX = 512;
const H1_KEPT = 5;
const HEADING_SEQUENCE_MAX = 500;
const ANCHOR_MAX = 200;
const OUTLINE_KEPT = 100;
const OUTLINE_TEXT_MAX = 200;
export const MAX_LINKS = 5_000;
export const X_ROBOTS_TAG_MAX = 512;
/** Counters stored as `smallint`. */
const SMALLINT_MAX = 32_767;

/**
 * Browsers stop nesting at about this depth. Reading nested headings costs the
 * depth times the size, so a far deeper document would stall the event loop.
 */
const MAX_NESTING = 1_000;

export type PageLinkRel = "nofollow" | "sponsored" | "ugc";

export type PageLink = {
  target: string;
  anchor: string;
  rel: PageLinkRel[];
  internal: boolean;
};

/** One of the headings H1 to H3, in the order of the page. */
export type OutlineHeading = { level: number; text: string };

export type PageSignals = {
  parseFailed: boolean;
  /** The transport cut the document; every count is then a lower bound. */
  truncated: boolean;
  title: string | null;
  metaDescription: string | null;
  h1Texts: string[];
  h1Count: number;
  headingSequence: string;
  headingOutline: OutlineHeading[];
  /** How often the text says `keyword`; null when none was asked for. */
  keywordHits: number | null;
  wordCount: number;
  contentHash: string | null;
  /**
   * The same, read from the main content only: the frame the whole site shares
   * (navigation, footer, sidebars, banners) is left out and hashed on its own.
   */
  mainWordCount: number;
  mainContentHash: string | null;
  mainInternalLinkCount: number;
  frameHash: string | null;
  frameInternalLinkCount: number;
  /** Which reading of the main content produced these values. */
  extractionVersion: number;
  imageCount: number;
  imagesMissingAlt: number;
  canonicalHtml: string | null;
  canonicalHtmlCount: number;
  canonicalHeader: string | null;
  metaRobots: string | null;
  xRobotsTag: string | null;
  noindex: boolean;
  /** An empty application root directly in `<body>`. */
  hasAppRoot: boolean;
  scriptCount: number;
  /** JSON-LD as judged (`blocks: 0` when none); null when the page was not read. */
  structuredData: StructuredDataSummary | null;
  links: PageLink[];
  linksTruncated: boolean;
  internalLinkCount: number;
  externalLinkCount: number;
};

/** What a detail collector reads once the base signals are done. */
export type DocumentView = {
  elements: Element[];
  head: Element | undefined;
  body: Element | undefined;
  lang: string | undefined;
  /** Base URL used for links. */
  base: string;
  /** Text of a, h1, h2, h3 and title elements, cut at `max`. */
  label: (element: Element, max: number) => string;
  resolve: (href: string) => { internal: boolean; url: URL } | null;
  /** Collapsed main content text. */
  mainText: string;
  signals: PageSignals;
};

export type DetailCollector = {
  onElement(element: Element, inContent: boolean): void;
  finish(view: DocumentView): void;
};

export type PageSignalsInput = {
  /** Bytes as received, or the text of an already decoded (rendered) document. */
  body: Buffer | string;
  headers: Headers;
  finalUrl: string;
  truncated: boolean;
  /** Link hosts that count as the site's own. */
  siteHosts: Iterable<string>;
  /**
   * Each `X-Robots-Tag` header on its own. `headers` joins them, after which an
   * agent prefix in one would seem to cover the next.
   */
  robotsTags?: string[];
  /** The page's main keyword, to count how often the text repeats it. */
  keyword?: string;
  /** Reads more of the same document in the same pass. */
  detail?: DetailCollector;
};

/* ── Decoding ───────────────────────────────────────────────────────────── */

function decoderFor(label: string | undefined): TextDecoder | null {
  if (!label) return null;
  try {
    return new TextDecoder(label);
  } catch {
    return null;
  }
}

function decode(body: Buffer, contentType: string | null): string {
  const fromHeader = decoderFor(
    contentType?.match(/;\s*charset\s*=\s*"?([^";\s]+)/i)?.[1],
  );
  if (fromHeader) return fromHeader.decode(body);

  if (body[0] === 0xef && body[1] === 0xbb && body[2] === 0xbf) {
    return new TextDecoder("utf-8").decode(body);
  }
  if (body[0] === 0xff && body[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(body);
  }
  if (body[0] === 0xfe && body[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(body);
  }

  const head = body.subarray(0, 1024).toString("latin1");
  let label = head.match(
    /<meta[^>]+?charset\s*=\s*["']?\s*([a-z0-9_:.-]+)/i,
  )?.[1];
  // A UTF-16 document could not have been read this far as single bytes.
  if (label?.toLowerCase().startsWith("utf-16")) label = "utf-8";
  return (decoderFor(label) ?? new TextDecoder("utf-8")).decode(body);
}

/* ── Small helpers ──────────────────────────────────────────────────────── */

/** Cuts without splitting a surrogate pair, which Postgres `jsonb` refuses. */
function cut(value: string, max: number): string {
  if (value.length <= max) return value;
  const last = value.charCodeAt(max - 1);
  return value.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max);
}

function tokens(value: string | undefined): string[] {
  return value?.toLowerCase().split(/\s+/).filter(Boolean) ?? [];
}

function httpUrl(value: string, base: string): URL | null {
  try {
    const url = new URL(value, base);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

function visibleText(root: Node): string {
  const parts: string[] = [];
  const boundary = (node: Node) => {
    if (isElement(node) && !INLINE.has(node.tagName)) parts.push(" ");
  };
  walk(
    root,
    (node) => {
      if (node.nodeName === "#text") {
        parts.push((node as DefaultTreeAdapterTypes.TextNode).value);
        return;
      }
      if (!isElement(node)) return;
      if (NOT_VISIBLE.has(node.tagName) || attr(node, "hidden") !== undefined) {
        return false;
      }
      boundary(node);
    },
    boundary,
  );
  return collapse(parts.join(""));
}

/* ── Words ──────────────────────────────────────────────────────────────── */

const SEGMENT_CHUNK = 2_000;

/** Latin letters: A-Z, a-z, and À-ÿ without × and ÷. */
function isLatinLetter(code: number): boolean {
  return (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    (code >= 192 && code <= 255 && code !== 215 && code !== 247)
  );
}

/**
 * Splits collapsed text (single spaces) into the words that are plain: Latin
 * letters between spaces with at most one closing mark `.,;:!?`, one word in
 * every locale. Most text is this, and asking the segmenter costs far more.
 * Returns their number and the rest, still joined by single spaces.
 */
function takePlainWords(text: string): { plain: number; rest: string } {
  let plain = 0;
  let rest = "";
  const length = text.length;
  let start = 0;
  while (start < length) {
    let end = text.indexOf(" ", start);
    if (end === -1) end = length;
    let at = start;
    while (at < end && isLatinLetter(text.charCodeAt(at))) at += 1;
    const letters = at - start;
    if (
      letters > 0 &&
      (at === end || (at === end - 1 && ".,;:!?".includes(text[at]!)))
    ) {
      plain += 1;
    } else if (end > start) {
      rest += rest ? ` ${text.slice(start, end)}` : text.slice(start, end);
    }
    start = end + 1;
  }
  return { plain, rest };
}

/**
 * Word-like segments, which also counts Chinese, Japanese and Thai. The text is
 * collapsed already. Long text is
 * segmented in pieces cut at a space or a full stop, because the cost of one
 * `segment()` call grows faster than its length.
 */
function countWords(text: string, lang: string | undefined): number {
  let segmenter: Intl.Segmenter;
  try {
    segmenter = new Intl.Segmenter(lang || undefined, { granularity: "word" });
  } catch {
    segmenter = new Intl.Segmenter(undefined, { granularity: "word" });
  }

  const { plain, rest } = takePlainWords(text);
  let count = plain;

  let start = 0;
  while (start < rest.length) {
    let end = Math.min(start + SEGMENT_CHUNK, rest.length);
    if (end < rest.length) {
      const piece = rest.slice(start, end);
      const at = Math.max(piece.lastIndexOf(" "), piece.lastIndexOf("。"));
      if (at > 0) end = start + at + 1;
    }
    for (const segment of segmenter.segment(rest.slice(start, end))) {
      if (segment.isWordLike) count += 1;
    }
    start = end;
  }
  return count;
}

/* ── Headers ────────────────────────────────────────────────────────────── */

function canonicalFromLinkHeader(
  value: string | null,
  finalUrl: string,
): string | null {
  if (!value) return null;
  const entry =
    /<([^>]*)>((?:\s*;\s*[^;,=\s]+(?:\s*=\s*(?:"[^"]*"|[^;,]*))?)*)/g;
  for (const [, target, params] of value.matchAll(entry)) {
    const rel = params!.match(/;\s*rel\s*=\s*(?:"([^"]*)"|([^;,\s]+))/i);
    if (!tokens(rel?.[1] ?? rel?.[2]).includes("canonical")) continue;
    return httpUrl(target!, finalUrl)?.href ?? null;
  }
  return null;
}

/** Directives that themselves contain a colon, so are not an agent prefix. */
const VALUED_DIRECTIVES = new Set([
  "max-snippet",
  "max-image-preview",
  "max-video-preview",
  "unavailable_after",
]);

export function forbidsIndexing(directive: string): boolean {
  return directive === "noindex" || directive === "none";
}

/** An agent prefix covers the directives after it, up to the next prefix. */
export function headerForbidsIndexing(value: string | null): boolean {
  let agent: string | null = null;
  for (const part of value?.toLowerCase().split(",") ?? []) {
    let directive = part.trim();
    const prefixed = directive.match(/^([^\s:]+)\s*:\s*(.*)$/);
    if (prefixed && !VALUED_DIRECTIVES.has(prefixed[1]!)) {
      agent = prefixed[1]!;
      directive = prefixed[2]!;
    }
    if (
      (agent === null || agent === "googlebot") &&
      forbidsIndexing(directive)
    ) {
      return true;
    }
  }
  return false;
}

/* ── Application root ───────────────────────────────────────────────────── */

/** The ids frameworks mount an application into. */
const APP_ROOT_IDS = new Set(["root", "app", "__next", "__nuxt"]);

/** No element and no text; comments do not count. */
function isEmpty(element: Element): boolean {
  return element.childNodes.every(
    (child) =>
      child.nodeName === "#comment" ||
      (child.nodeName === "#text" &&
        !(child as DefaultTreeAdapterTypes.TextNode).value.trim()),
  );
}

/* ── Extraction ─────────────────────────────────────────────────────────── */

function emptySignals(truncated: boolean): PageSignals {
  return {
    parseFailed: false,
    truncated,
    title: null,
    metaDescription: null,
    h1Texts: [],
    h1Count: 0,
    headingSequence: "",
    headingOutline: [],
    keywordHits: null,
    wordCount: 0,
    contentHash: null,
    mainWordCount: 0,
    mainContentHash: null,
    mainInternalLinkCount: 0,
    frameHash: null,
    frameInternalLinkCount: 0,
    extractionVersion: EXTRACTION_VERSION,
    imageCount: 0,
    imagesMissingAlt: 0,
    canonicalHtml: null,
    canonicalHtmlCount: 0,
    canonicalHeader: null,
    metaRobots: null,
    xRobotsTag: null,
    noindex: false,
    hasAppRoot: false,
    scriptCount: 0,
    structuredData: null,
    links: [],
    linksTruncated: false,
    internalLinkCount: 0,
    externalLinkCount: 0,
  };
}

/** Elements whose own text is reported. */
const LABELLED = new Set(["a", "h1", "h2", "h3", "title"]);

type Collected = {
  elements: Element[];
  head: Element | undefined;
  body: Element | undefined;
  lang: string | undefined;
  /**
   * Text of an element, an image counting as its `alt`, cut at `max`. The
   * document's text is laid out once and each element is a stretch of it:
   * reading every subtree separately would cost depth times size.
   */
  label: (element: Element, max: number) => string;
};

/** Every HTML-namespace element in document order, and their text. */
function collect(document: Node): Collected {
  const parts: string[] = [];
  let length = 0;
  let afterSpace = true;
  const write = (value: string) => {
    let chunk = value.replace(UNCOLLAPSED, " ");
    if (afterSpace && chunk.startsWith(" ")) chunk = chunk.slice(1);
    if (!chunk) return;
    parts.push(chunk);
    length += chunk.length;
    afterSpace = chunk.endsWith(" ");
  };
  const stretches = new Map<Node, { start: number; end: number }>();
  let text = "";

  const found: Collected = {
    elements: [],
    head: undefined,
    body: undefined,
    lang: undefined,
    label: (element, max) => {
      const stretch = stretches.get(element);
      if (!stretch) return "";
      // Two more than `max`: a leading space, and room to cut whole characters.
      const end = Math.min(stretch.end, stretch.start + max + 2);
      return cut(text.slice(stretch.start, end).trim(), max);
    },
  };
  let depth = 0;
  walk(
    document,
    (node) => {
      if (node.nodeName === "#text") {
        write((node as DefaultTreeAdapterTypes.TextNode).value);
        return false;
      }
      if (depth >= MAX_NESTING) throw new Error("Document nests too deeply");
      depth += 1;
      if (!isElement(node)) return;

      const html = node.namespaceURI === HTML_NS;
      if (html) {
        if (node.tagName === "html") found.lang = attr(node, "lang")?.trim();
        if (node.tagName === "head") found.head ??= node;
        if (node.tagName === "body") found.body ??= node;
        found.elements.push(node);
        if (LABELLED.has(node.tagName)) {
          stretches.set(node, { start: length, end: length });
        }
        if (node.tagName === "img") write(` ${attr(node, "alt") ?? ""} `);
        if (node.tagName === "br") write(" ");
      }
      // Code is not text. Skipping the children also skips `leave`.
      if (node.tagName === "script" || node.tagName === "style") {
        depth -= 1;
        return false;
      }
    },
    (node) => {
      depth -= 1;
      const stretch = stretches.get(node);
      if (stretch) stretch.end = length;
    },
  );
  text = parts.join("");
  return found;
}

type Target = { internal: boolean; url: URL };

/**
 * Resolves an href against the page once. The same href stands on many
 * anchors, and the links and the main content both ask for it.
 */
function targetResolver(base: string, siteHosts: Set<string>) {
  const known = new Map<string, Target | null>();
  return (href: string): Target | null => {
    let target = known.get(href);
    if (target === undefined) {
      const url = httpUrl(href, base);
      if (url) url.hash = "";
      target = url ? { internal: siteHosts.has(url.hostname), url } : null;
      known.set(href, target);
    }
    return target;
  };
}

function readLinks(
  anchors: Element[],
  label: Collected["label"],
  resolve: (href: string) => Target | null,
  signals: PageSignals,
): void {
  for (const anchor of anchors) {
    const href = attr(anchor, "href")?.trim();
    // `javascript:`, `mailto:`, `tel:` and `data:` fail the scheme test below.
    if (href === undefined || href.startsWith("#")) continue;
    const target = resolve(href);
    if (!target) continue;
    const { url, internal } = target;
    if (internal) signals.internalLinkCount += 1;
    else signals.externalLinkCount += 1;

    if (signals.links.length >= MAX_LINKS) {
      signals.linksTruncated = true;
      continue;
    }
    const rel = tokens(attr(anchor, "rel"));
    signals.links.push({
      target: url.href,
      anchor: label(anchor, ANCHOR_MAX),
      rel: (["nofollow", "sponsored", "ugc"] as const).filter((token) =>
        rel.includes(token),
      ),
      internal,
    });
  }
}

function read(input: PageSignalsInput): PageSignals {
  const { headers, finalUrl, truncated } = input;
  const html =
    typeof input.body === "string"
      ? input.body
      : decode(input.body, headers.get("content-type"));
  const { elements, head, body, lang, label } = collect(parse(html));
  const signals = emptySignals(truncated);
  // A page without a frame has the same text as its main content.
  const counts = new Map<string, number>();
  const counted = (value: string) => {
    let count = counts.get(value);
    if (count === undefined) {
      count = countWords(value, lang);
      counts.set(value, count);
    }
    return count;
  };
  const byTag = (tag: string) => elements.filter((e) => e.tagName === tag);

  const baseHref = byTag("base")
    .map((e) => attr(e, "href"))
    .map((href) => (href ? httpUrl(href.trim(), finalUrl) : null))
    .find((url) => url !== null);
  const base = baseHref?.href ?? finalUrl;

  const title = byTag("title")[0];
  signals.title = title ? label(title, TITLE_MAX) || null : null;

  const robots: string[] = [];
  for (const meta of byTag("meta")) {
    const name = attr(meta, "name")?.trim().toLowerCase();
    const content = attr(meta, "content");
    if (!content) continue;
    if (name === "description") {
      signals.metaDescription ??=
        cut(collapse(content), DESCRIPTION_MAX) || null;
    }
    if (name === "robots" || name === "googlebot") {
      robots.push(
        ...content
          .toLowerCase()
          .split(",")
          .map((directive) => collapse(directive))
          .filter(Boolean),
      );
    }
  }
  signals.metaRobots = [...new Set(robots)].join(", ") || null;

  let headings = "";
  for (const element of elements) {
    const level = element.tagName.match(/^h([1-6])$/)?.[1];
    if (!level) continue;
    headings += level;
    if (Number(level) <= 3 && signals.headingOutline.length < OUTLINE_KEPT) {
      signals.headingOutline.push({
        level: Number(level),
        text: label(element, OUTLINE_TEXT_MAX),
      });
    }
    if (level !== "1") continue;
    const text = label(element, H1_MAX);
    if (!text) continue;
    signals.h1Count = Math.min(signals.h1Count + 1, SMALLINT_MAX);
    if (signals.h1Texts.length < H1_KEPT) {
      signals.h1Texts.push(text);
    }
  }
  signals.headingSequence = headings.slice(0, HEADING_SEQUENCE_MAX);

  for (const image of byTag("img")) {
    signals.imageCount += 1;
    if (attr(image, "alt") === undefined) signals.imagesMissingAlt += 1;
  }

  const canonicals = elements.filter(
    (e) =>
      e.tagName === "link" &&
      e.parentNode === head &&
      attr(e, "href") !== undefined &&
      tokens(attr(e, "rel")).includes("canonical"),
  );
  signals.canonicalHtmlCount = canonicals.length;
  const canonical = canonicals[0] && attr(canonicals[0], "href")!.trim();
  signals.canonicalHtml = canonical
    ? (httpUrl(canonical, base)?.href ?? null)
    : null;

  signals.canonicalHeader = canonicalFromLinkHeader(
    headers.get("link"),
    finalUrl,
  );
  signals.xRobotsTag =
    headers.get("x-robots-tag")?.slice(0, X_ROBOTS_TAG_MAX) ?? null;
  signals.noindex =
    robots.some(forbidsIndexing) ||
    (input.robotsTags?.length
      ? input.robotsTags
      : [headers.get("x-robots-tag")]
    ).some(headerForbidsIndexing);

  signals.hasAppRoot = elements.some(
    (element) =>
      element.parentNode === body &&
      APP_ROOT_IDS.has(attr(element, "id") ?? "") &&
      isEmpty(element),
  );
  const scripts = byTag("script");
  signals.scriptCount = scripts.length;
  const jsonLd = scripts
    .filter(
      (script) =>
        attr(script, "type")?.split(";")[0]?.trim().toLowerCase() ===
        "application/ld+json",
    )
    .map((script) =>
      script.childNodes
        .map((child) =>
          child.nodeName === "#text"
            ? (child as DefaultTreeAdapterTypes.TextNode).value
            : "",
        )
        .join(""),
    );
  // A page that was read is always evaluated, with `blocks: 0` when it has
  // no JSON-LD. Null stays for pages that were not read at all, so a later
  // audit can tell "had none" from "never judged".
  signals.structuredData = summarizeStructuredData(jsonLd);

  const siteHosts = new Set(
    [...input.siteHosts].map((host) => host.toLowerCase()),
  );
  const resolve = targetResolver(base, siteHosts);
  readLinks(byTag("a"), label, resolve, signals);

  let mainText = "";
  if (body) {
    const main = extractMainContent(body, {
      countWords: (value) => counted(value),
      resolveLink: (href) => {
        const target = resolve(href);
        return target && { internal: target.internal, target: target.url };
      },
      onElement: input.detail
        ? (element, inContent) => input.detail!.onElement(element, inContent)
        : undefined,
      keepText: input.detail !== undefined,
    });
    mainText = main.text ?? "";
    signals.mainWordCount = main.wordCount;
    signals.mainContentHash = main.hash;
    signals.mainInternalLinkCount = main.internalLinkCount;
    signals.frameHash = main.frameHash;
    signals.frameInternalLinkCount = main.frameInternalLinkCount;
  }

  const text = body ? visibleText(body) : "";
  signals.wordCount = counted(text);
  if (input.keyword) {
    signals.keywordHits = countPhrase(matchWords(text), input.keyword);
  }
  signals.contentHash =
    signals.wordCount === 0
      ? null
      : createHash("sha256")
          .update(collapse(text.normalize("NFKC").toLowerCase()))
          .digest("hex");

  input.detail?.finish({
    elements,
    head,
    body,
    lang,
    base,
    label,
    resolve,
    mainText,
    signals,
  });

  return signals;
}

/** Never throws: a document that cannot be read gives `parseFailed`. */
export function extractPageSignals(input: PageSignalsInput): PageSignals {
  try {
    return read(input);
  } catch {
    return { ...emptySignals(input.truncated), parseFailed: true };
  }
}
