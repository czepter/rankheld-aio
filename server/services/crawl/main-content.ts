// Tells a page's own content from the frame the whole site shares
// (navigation, header, footer, sidebars, banners, related-post widgets).
//
// Events about content must not fire on every page when one menu item
// changes, so the content is read apart from the frame. Semantic markup comes
// first; a page without it falls back to a link-density test per text block.

import { createHash } from "node:crypto";

import {
  attr,
  collapse,
  INLINE,
  isElement,
  NOT_VISIBLE,
  walk,
  type Element,
  type Node,
  type TextNode,
} from "./html-tree";

/**
 * Bump when anything here changes what a page yields. Rows are only compared
 * when they carry the same version, so a new reader never reports a change on
 * every page at once.
 */
export const EXTRACTION_VERSION = 1;

/**
 * Words of an id or class token (split at `-`, `_`, `:` and camelCase) that
 * mark a frame region. A token counts only when one of its parts is exactly one
 * of these words, so `navigation-guide-article` or `headless` are left alone.
 *
 * `structure` is the site's own frame: it is hashed as the frame. `widget` is
 * furniture that comes and goes per page (a cookie banner, rotating related
 * posts); it is left out of the content and out of the frame hash.
 */
export const FRAME_CLASS_WORDS = {
  structure: [
    "nav",
    "navbar",
    "menu",
    "menus",
    "header",
    "footer",
    "sidebar",
    "breadcrumb",
    "breadcrumbs",
  ],
  widget: [
    "cookie",
    "cookies",
    "consent",
    "banner",
    "related",
    "share",
    "sharing",
    "social",
    "newsletter",
    "widget",
    "widgets",
  ],
} as const;

/** Elements that are frame wherever they stand. */
const FRAME_TAGS = new Set(["nav", "header", "footer", "aside"]);
const FRAME_ROLES = new Set([
  "navigation",
  "banner",
  "contentinfo",
  "complementary",
]);
/** Furniture by role: not the page's content, not part of the frame hash. */
const WIDGET_ROLES = new Set(["search", "dialog", "alertdialog"]);

export const MAIN_CONTENT_LIMITS = {
  /**
   * A block with a frame-like class that has this many words, mostly not links,
   * is prose that happens to carry the word, so it is kept.
   */
  keepWords: 80,
  keepLinkDensity: 0.25,
  /** A form with fewer words than this is a search or sign-up box. */
  formMaxWords: 40,
  /** Several articles: one is the page's when it holds this share of the text. */
  dominantArticleShare: 0.6,
  /** Without semantic markup: a block above this link share is frame. */
  blockLinkDensity: 0.5,
  /** ... and so is a short block that is made of a link. */
  shortBlockWords: 8,
} as const;

const WORD_CLASS = new Map<string, "structure" | "widget">([
  ...FRAME_CLASS_WORDS.structure.map((w) => [w, "structure"] as const),
  ...FRAME_CLASS_WORDS.widget.map((w) => [w, "widget"] as const),
]);

function patternClass(element: Element): "structure" | "widget" | null {
  for (const name of ["class", "id"]) {
    const value = attr(element, name);
    if (!value) continue;
    for (const token of value.split(/\s+/)) {
      for (const part of token.split(/[-_:]|(?<=[a-z0-9])(?=[A-Z])/)) {
        const hit = WORD_CLASS.get(part.toLowerCase());
        if (hit) return hit;
      }
    }
  }
  return null;
}

/* ── Volatile text ──────────────────────────────────────────────────────── */

const MONTHS =
  "januar|februar|märz|april|mai|juni|juli|august|september|oktober|november|dezember";

/** Text that differs on every request without the page having changed. */
const VOLATILE: RegExp[] = [
  /\bvor\s+(?:\d+|einer|einem|ein)\s+(?:sekunden?|minuten?|stunden?|tagen?|wochen?|monaten?|jahren?)\b/g,
  /\b\d+\s+(?:seconds?|minutes?|hours?|days?|weeks?|months?|years?)\s+ago\b/g,
  /\b(?:gerade eben|just now)\b/g,
  /(?:©|\(c\)|copyright)\s*\d{4}(?:\s*[-–]\s*\d{4})?/g,
  /\b\d{4}-\d{2}-\d{2}(?:[t ]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?z?)?\b/g,
  /\b\d{1,2}\.\s?\d{1,2}\.\s?\d{2,4}\b/g,
  new RegExp(`\\b\\d{1,2}\\.\\s?(?:${MONTHS})\\s+\\d{4}\\b`, "g"),
  /\b\d{1,2}:\d{2}(?::\d{2})?(?:\s?uhr)?\b/g,
];

/** Lower-cased, without volatile stamps, whitespace collapsed. */
export function normaliseForHash(text: string): string {
  let value = text.normalize("NFKC").toLowerCase();
  for (const pattern of VOLATILE) value = value.replace(pattern, " ");
  return collapse(value);
}

const sha256 = (value: string) =>
  createHash("sha256").update(value).digest("hex");

/* ── Reading ────────────────────────────────────────────────────────────── */

export type MainContent = {
  wordCount: number;
  /** Null when the main content has no text. */
  hash: string | null;
  /** Internal links inside the main content. */
  internalLinkCount: number;
  /** Null when there is no frame text or link. */
  frameHash: string | null;
  frameInternalLinkCount: number;
};

export type MainContentDeps = {
  countWords: (text: string) => number;
  /** The target without fragment, or null for a link that is not followed. */
  resolveLink: (href: string) => { internal: boolean; target: URL } | null;
};

type Measure = {
  chars: number;
  words: number;
  link: number;
};

type Totals = { own: Measure; total: Measure };

const zero = (): Measure => ({ chars: 0, words: 0, link: 0 });

function isHidden(element: Element): boolean {
  return (
    NOT_VISIBLE.has(element.tagName) ||
    attr(element, "hidden") !== undefined ||
    attr(element, "aria-hidden")?.toLowerCase() === "true"
  );
}

/**
 * Text, words and link text of every element: of its own text (nested blocks
 * left out) and of its whole subtree.
 */
function measure(body: Element): Map<Element, Totals> {
  const result = new Map<Element, Totals>();
  const stack: Totals[] = [{ own: zero(), total: zero() }];
  let anchors = 0;

  walk(
    body,
    (node) => {
      if (node.nodeName === "#text") {
        const text = collapse((node as TextNode).value);
        if (!text) return;
        const top = stack.at(-1)!;
        const words = text.split(" ").length;
        for (const m of [top.own, top.total]) {
          m.chars += text.length;
          m.words += words;
          if (anchors > 0) m.link += text.length;
        }
        return;
      }
      if (!isElement(node)) return;
      if (isHidden(node)) return false;
      if (node.tagName === "a") anchors += 1;
      stack.push({ own: zero(), total: zero() });
    },
    (node) => {
      if (!isElement(node)) return;
      const element = node;
      const done = stack.pop()!;
      if (element.tagName === "a") anchors -= 1;
      result.set(element, done);
      const parent = stack.at(-1)!;
      add(parent.total, done.total);
      if (INLINE.has(element.tagName)) add(parent.own, done.own);
    },
  );
  return result;
}

function add(into: Measure, from: Measure): void {
  into.chars += from.chars;
  into.words += from.words;
  into.link += from.link;
}

function pickRoot(
  body: Element,
  measures: Map<Element, Totals>,
): Element | null {
  const mains: Element[] = [];
  const articles: Element[] = [];
  let articleDepth = 0;
  walk(
    body,
    (node) => {
      if (!isElement(node)) return;
      if (isHidden(node)) return false;
      const role = attr(node, "role")?.toLowerCase();
      if (node.tagName === "main" || role === "main") mains.push(node);
      if (node.tagName === "article") {
        if (articleDepth === 0) articles.push(node);
        articleDepth += 1;
      }
    },
    (node) => {
      if (isElement(node) && node.tagName === "article") articleDepth -= 1;
    },
  );

  const words = (element: Element) => measures.get(element)?.total.words ?? 0;
  const main = mains.find((element) => words(element) > 0);
  if (main) return main;

  const filled = articles.filter((element) => words(element) > 0);
  if (filled.length === 1) return filled[0]!;
  const sum = filled.reduce((total, element) => total + words(element), 0);
  const biggest = filled.sort((a, b) => words(b) - words(a))[0];
  if (
    biggest &&
    words(biggest) >= sum * MAIN_CONTENT_LIMITS.dominantArticleShare
  ) {
    return biggest;
  }
  return null;
}

function ancestorsOf(element: Element): Set<Node> {
  const found = new Set<Node>();
  let node: Node | undefined = element.parentNode ?? undefined;
  while (node) {
    found.add(node);
    node = "parentNode" in node ? (node.parentNode ?? undefined) : undefined;
  }
  return found;
}

type Region = "content" | "frame" | "widget";

export function extractMainContent(
  body: Element,
  deps: MainContentDeps,
): MainContent {
  const measures = measure(body);
  const root = pickRoot(body, measures);
  const aboveRoot = root ? ancestorsOf(root) : new Set<Node>();
  const limits = MAIN_CONTENT_LIMITS;

  const content: string[] = [];
  const frame: string[] = [];
  const frameTargets = new Set<string>();
  let internalLinks = 0;
  let frameInternalLinks = 0;

  /** Frame by tag, role or class, unless it turns out to be prose. */
  const stripAs = (element: Element): "structure" | "widget" | null => {
    if (element === root || aboveRoot.has(element)) return null;
    if (element.tagName === "body" || element.tagName === "html") return null;
    const role = attr(element, "role")?.toLowerCase();
    if (FRAME_TAGS.has(element.tagName)) return "structure";
    if (role && FRAME_ROLES.has(role)) return "structure";
    if (role && WIDGET_ROLES.has(role)) return "widget";
    const total = measures.get(element)?.total;
    if (element.tagName === "form") {
      return total && total.words < limits.formMaxWords ? "widget" : null;
    }
    const hit = patternClass(element);
    if (!hit) return null;
    const prose =
      total &&
      total.words >= limits.keepWords &&
      total.link < total.chars * limits.keepLinkDensity;
    return prose ? null : hit;
  };

  const denseBlocks = new Map<Element, boolean>();
  const isDense = (block: Element): boolean => {
    let dense = denseBlocks.get(block);
    if (dense === undefined) {
      const own = measures.get(block)?.own;
      dense =
        !!own &&
        own.chars > 0 &&
        (own.link > own.chars * limits.blockLinkDensity ||
          (own.link > 0 && own.words < limits.shortBlockWords));
      denseBlocks.set(block, dense);
    }
    return dense;
  };

  const marks: Array<{
    structure: boolean;
    widget: boolean;
    root: boolean;
    block: boolean;
  }> = [];
  const blocks: Element[] = [];
  let structure = 0;
  let widget = 0;
  let inRoot = 0;

  const regionOfBlock = (): Region => {
    if (structure > 0) return "frame";
    if (widget > 0) return "widget";
    if (root) return inRoot > 0 ? "content" : "frame";
    const block = blocks.at(-1);
    return block && isDense(block) ? "frame" : "content";
  };

  const boundary = () => {
    content.push(" ");
    frame.push(" ");
  };

  walk(
    body,
    (node) => {
      if (node.nodeName === "#text") {
        const region = regionOfBlock();
        const value = (node as TextNode).value;
        if (region === "content") content.push(value);
        else if (region === "frame") frame.push(value);
        return;
      }
      if (!isElement(node)) return;
      if (isHidden(node)) return false;

      const strip = stripAs(node);
      const mark = {
        structure: strip === "structure",
        widget: strip === "widget",
        root: node === root,
        block: !INLINE.has(node.tagName),
      };
      marks.push(mark);
      if (mark.structure) structure += 1;
      if (mark.widget) widget += 1;
      if (mark.root) inRoot += 1;
      if (mark.block) {
        blocks.push(node);
        boundary();
      }

      if (node.tagName === "a") {
        const href = attr(node, "href")?.trim();
        const link =
          href === undefined || href.startsWith("#")
            ? null
            : deps.resolveLink(href);
        if (link?.internal) {
          const region = regionOfBlock();
          if (region === "content") internalLinks += 1;
          else if (region === "frame") frameInternalLinks += 1;
        }
        if (link && regionOfBlock() === "frame") {
          // Query strings carry tracking values; the path is the link.
          frameTargets.add(
            `${link.target.hostname.toLowerCase()}${link.target.pathname}`,
          );
        }
      }
    },
    (node) => {
      if (!isElement(node)) return;
      const mark = marks.pop()!;
      if (mark.structure) structure -= 1;
      if (mark.widget) widget -= 1;
      if (mark.root) inRoot -= 1;
      if (mark.block) {
        blocks.pop();
        boundary();
      }
    },
  );

  const contentText = collapse(content.join(""));
  const frameText = normaliseForHash(frame.join(""));
  const hashed = normaliseForHash(contentText);

  return {
    wordCount: contentText ? deps.countWords(contentText) : 0,
    hash: hashed ? sha256(hashed) : null,
    internalLinkCount: internalLinks,
    frameHash:
      frameText || frameTargets.size > 0
        ? sha256([frameText, ...[...frameTargets].sort()].join("\n"))
        : null,
    frameInternalLinkCount: frameInternalLinks,
  };
}
