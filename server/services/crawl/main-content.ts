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
  type TextNode,
} from "./html-tree";

/**
 * Bump when anything here changes what a page yields. Rows are only compared
 * when they carry the same version, so a new reader never reports a change on
 * every page at once.
 */
export const EXTRACTION_VERSION = 2;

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

/** Class tokens of a page builder whose generic block wrapper is a "widget". */
const BUILDER_PREFIX = /^elementor[-_]/i;
const BUILDER_BLOCK_WORDS = new Set(["widget", "widgets"]);

/** Class and id strings repeat a lot within a page; the answer is per string. */
const patternCache = new Map<string, "structure" | "widget" | null>();
const PATTERN_CACHE_MAX = 5_000;

function patternOf(value: string): "structure" | "widget" | null {
  let hit = patternCache.get(value);
  if (hit !== undefined) return hit;
  hit = null;
  scan: for (const token of value.split(/\s+/)) {
    // A page builder calls every block a widget, text included; only the
    // words after its prefix say what the block is.
    const builder = BUILDER_PREFIX.test(token);
    for (const part of token.split(/[-_:]|(?<=[a-z0-9])(?=[A-Z])/)) {
      const lower = part.toLowerCase();
      if (builder && BUILDER_BLOCK_WORDS.has(lower)) continue;
      const word = WORD_CLASS.get(lower);
      if (word) {
        hit = word;
        break scan;
      }
    }
  }
  if (patternCache.size >= PATTERN_CACHE_MAX) patternCache.clear();
  patternCache.set(value, hit);
  return hit;
}

/** The class attribute is read before the id, and the first hit wins. */
function patternClass(
  classValue: string | undefined,
  idValue: string | undefined,
): "structure" | "widget" | null {
  return (
    (classValue ? patternOf(classValue) : null) ??
    (idValue ? patternOf(idValue) : null)
  );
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

/**
 * A cheap test that a pattern could match at all, in the order of `VOLATILE`.
 * Most text has no digit, and then only the patterns made of words apply.
 */
const COULD_MATCH: Array<(value: string, digits: boolean) => boolean> = [
  (value) => value.includes("vor"),
  (value, digits) => digits && value.includes("ago"),
  (value) => value.includes("gerade eben") || value.includes("just now"),
  (value, digits) => digits,
  (value, digits) => digits,
  (value, digits) => digits,
  (value, digits) => digits,
  (value, digits) => digits,
];

/** Lower-cased, without volatile stamps, whitespace collapsed. */
export function normaliseForHash(text: string): string {
  let value = text.normalize("NFKC").toLowerCase();
  const digits = /\d/.test(value);
  VOLATILE.forEach((pattern, index) => {
    if (COULD_MATCH[index]!(value, digits)) value = value.replace(pattern, " ");
  });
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
  /** The collapsed content text; set only when `keepText` is asked for. */
  text?: string;
};

export type MainContentDeps = {
  countWords: (text: string) => number;
  /** The target without fragment, or null for a link that is not followed. */
  resolveLink: (href: string) => { internal: boolean; target: URL } | null;
  /**
   * Called for every visible element when entered. `inContent` is true when the
   * element lies in the page's own content, the region the word count and the
   * content hash read. Never fires for elements in NOT_VISIBLE (script, style,
   * noscript, template, svg, iframe).
   */
  onElement?: (element: Element, inContent: boolean) => void;
  keepText?: boolean;
};

/**
 * What one element is, read once from its attributes. Set by `readAttributes`
 * (module scratch, so a pass over a large tree allocates nothing per element).
 */
let hiddenAttr = false;
let roleAttr: string | undefined;
let classAttr: string | undefined;
let idAttr: string | undefined;

function readAttributes(element: Element): void {
  hiddenAttr = false;
  roleAttr = undefined;
  classAttr = undefined;
  idAttr = undefined;
  for (const { name, value } of element.attrs) {
    switch (name) {
      case "hidden":
        hiddenAttr = true;
        break;
      case "aria-hidden":
        if (value.toLowerCase() === "true") hiddenAttr = true;
        break;
      case "role":
        roleAttr ??= value.toLowerCase();
        break;
      case "class":
        classAttr ??= value;
        break;
      case "id":
        idAttr ??= value;
        break;
    }
  }
}

const isHiddenTag = (element: Element) => NOT_VISIBLE.has(element.tagName);

/** The characters of `collapse(value)` and its words, without building it. */
let scanChars = 0;
let scanWords = 0;

function isSpace(code: number): boolean {
  return (
    code === 32 ||
    (code >= 9 && code <= 13) ||
    code === 160 ||
    (code > 255 &&
      (code === 0x1680 ||
        (code >= 0x2000 && code <= 0x200a) ||
        code === 0x2028 ||
        code === 0x2029 ||
        code === 0x202f ||
        code === 0x205f ||
        code === 0x3000 ||
        code === 0xfeff))
  );
}

function scanText(value: string): void {
  let chars = 0;
  let words = 0;
  let inWord = false;
  for (let i = 0; i < value.length; i++) {
    if (isSpace(value.charCodeAt(i))) {
      inWord = false;
    } else {
      // A run of whitespace between words is one space.
      if (!inWord) {
        if (words > 0) chars += 1;
        words += 1;
        inWord = true;
      }
      chars += 1;
    }
  }
  scanChars = chars;
  scanWords = words;
}

/* Frame kinds, before the exemptions that depend on the root. */
const KIND_NONE = 0;
const KIND_STRUCTURE = 1;
const KIND_WIDGET = 2;

/**
 * What the first pass learns about the tree, by element ordinal: the order in
 * which the visible elements are entered. The second pass walks the same
 * elements in the same order, so an ordinal stands for an element without a
 * map from elements to values.
 *
 * `own` is an element's own text (nested blocks left out), `total` its whole
 * subtree. Slot 0 is the stand-in for everything above the body.
 */
type Measures = {
  ownChars: Int32Array;
  ownWords: Int32Array;
  ownLink: Int32Array;
  totalWords: Int32Array;
  /** The last ordinal inside the element's subtree. */
  last: Int32Array;
  /** Frame kind of the element by tag, role, form size or class. */
  kind: Int8Array;
  /** The ordinal of the page's own content, or -1 without semantic markup. */
  root: number;
};

/**
 * The arrays of one pass, kept between calls: a large page needs tens of
 * thousands of slots, and allocating them anew for every page is mostly
 * garbage. The caller finishes with them before the next call starts.
 */
let capacity = 0;
let ownChars = new Int32Array(0);
let ownWords = new Int32Array(0);
let ownLink = new Int32Array(0);
let totalChars = new Int32Array(0);
let totalWords = new Int32Array(0);
let totalLink = new Int32Array(0);
let last = new Int32Array(0);
let kind = new Int8Array(0);
/** Class or id hit, which a long prose block can outweigh. */
let classHit = new Int8Array(0);
let isForm = new Int8Array(0);

function widen<T extends Int32Array | Int8Array>(array: T, size: number): T {
  const wider = new (array.constructor as new (n: number) => T)(size);
  wider.set(array);
  return wider;
}

/** Room for `needed` slots; the new ones are zero. */
function reserve(needed: number): void {
  if (needed <= capacity) return;
  capacity = Math.max(needed, capacity * 2, 4096);
  ownChars = widen(ownChars, capacity);
  ownWords = widen(ownWords, capacity);
  ownLink = widen(ownLink, capacity);
  totalChars = widen(totalChars, capacity);
  totalWords = widen(totalWords, capacity);
  totalLink = widen(totalLink, capacity);
  last = widen(last, capacity);
  kind = widen(kind, capacity);
  classHit = widen(classHit, capacity);
  isForm = widen(isForm, capacity);
}

function measure(body: Element): Measures {
  const limits = MAIN_CONTENT_LIMITS;
  // Slot 0 is the stand-in for everything above the body.
  reserve(1);
  for (const array of [
    ownChars,
    ownWords,
    ownLink,
    totalChars,
    totalWords,
    totalLink,
    last,
    kind,
    classHit,
    isForm,
  ]) {
    array[0] = 0;
  }
  let count = 1;
  const open = [0];
  let anchors = 0;
  let articleDepth = 0;
  const mains: number[] = [];
  const articles: number[] = [];

  walk(
    body,
    (node) => {
      if (node.nodeName === "#text") {
        scanText((node as TextNode).value);
        if (scanChars === 0) return;
        const top = open[open.length - 1]!;
        ownChars[top] = ownChars[top]! + scanChars;
        ownWords[top] = ownWords[top]! + scanWords;
        totalChars[top] = totalChars[top]! + scanChars;
        totalWords[top] = totalWords[top]! + scanWords;
        if (anchors > 0) {
          ownLink[top] = ownLink[top]! + scanChars;
          totalLink[top] = totalLink[top]! + scanChars;
        }
        return;
      }
      if (!isElement(node)) return;
      readAttributes(node);
      if (hiddenAttr || isHiddenTag(node)) return false;

      const ordinal = count;
      count += 1;
      reserve(count);
      ownChars[ordinal] = 0;
      ownWords[ordinal] = 0;
      ownLink[ordinal] = 0;
      totalChars[ordinal] = 0;
      totalWords[ordinal] = 0;
      totalLink[ordinal] = 0;
      last[ordinal] = ordinal;
      open.push(ordinal);

      const tag = node.tagName;
      if (tag === "a") anchors += 1;
      if (tag === "main" || roleAttr === "main") mains.push(ordinal);
      if (tag === "article") {
        if (articleDepth === 0) articles.push(ordinal);
        articleDepth += 1;
      }

      let own = KIND_NONE;
      if (FRAME_TAGS.has(tag)) own = KIND_STRUCTURE;
      else if (roleAttr && FRAME_ROLES.has(roleAttr)) own = KIND_STRUCTURE;
      else if (roleAttr && WIDGET_ROLES.has(roleAttr)) own = KIND_WIDGET;
      kind[ordinal] = own;
      isForm[ordinal] = tag === "form" ? 1 : 0;
      const hit = own === KIND_NONE ? patternClass(classAttr, idAttr) : null;
      classHit[ordinal] =
        hit === "structure"
          ? KIND_STRUCTURE
          : hit === "widget"
            ? KIND_WIDGET
            : KIND_NONE;
    },
    (node) => {
      if (!isElement(node)) return;
      const ordinal = open.pop()!;
      const parent = open[open.length - 1]!;
      if (node.tagName === "a") anchors -= 1;
      if (node.tagName === "article") articleDepth -= 1;
      last[ordinal] = count - 1;

      totalChars[parent] = totalChars[parent]! + totalChars[ordinal]!;
      totalWords[parent] = totalWords[parent]! + totalWords[ordinal]!;
      totalLink[parent] = totalLink[parent]! + totalLink[ordinal]!;
      if (INLINE.has(node.tagName)) {
        ownChars[parent] = ownChars[parent]! + ownChars[ordinal]!;
        ownWords[parent] = ownWords[parent]! + ownWords[ordinal]!;
        ownLink[parent] = ownLink[parent]! + ownLink[ordinal]!;
      }

      // Forms and classes need the size of the element, known only now.
      if (kind[ordinal] === KIND_NONE) {
        if (isForm[ordinal] === 1) {
          kind[ordinal] =
            totalWords[ordinal]! < limits.formMaxWords
              ? KIND_WIDGET
              : KIND_NONE;
        } else if (classHit[ordinal] !== KIND_NONE) {
          const prose =
            totalWords[ordinal]! >= limits.keepWords &&
            totalLink[ordinal]! < totalChars[ordinal]! * limits.keepLinkDensity;
          kind[ordinal] = prose ? KIND_NONE : classHit[ordinal]!;
        }
      }
    },
  );

  const words = (ordinal: number) => totalWords[ordinal]!;
  let root = mains.find((ordinal) => words(ordinal) > 0) ?? -1;
  if (root === -1) {
    const filled = articles.filter((ordinal) => words(ordinal) > 0);
    if (filled.length === 1) {
      root = filled[0]!;
    } else if (filled.length > 1) {
      const sum = filled.reduce((total, ordinal) => total + words(ordinal), 0);
      let biggest = filled[0]!;
      for (const ordinal of filled) {
        if (words(ordinal) > words(biggest)) biggest = ordinal;
      }
      if (words(biggest) >= sum * limits.dominantArticleShare) root = biggest;
    }
  }

  return { ownChars, ownWords, ownLink, totalWords, last, kind, root };
}

export function extractMainContent(
  body: Element,
  deps: MainContentDeps,
): MainContent {
  const measures = measure(body);
  const { root, last, kind } = measures;
  const limits = MAIN_CONTENT_LIMITS;

  const content: string[] = [];
  const frame: string[] = [];
  const frameTargets = new Set<string>();
  let internalLinks = 0;
  let frameInternalLinks = 0;
  // A boundary after a boundary adds nothing once whitespace is collapsed.
  let contentOpen = false;
  let frameOpen = false;

  const MARK_STRUCTURE = 1;
  const MARK_WIDGET = 2;
  const MARK_ROOT = 4;
  const MARK_BLOCK = 8;
  const marks: number[] = [];
  const blocks: number[] = [];
  let structure = 0;
  let widget = 0;
  let inRoot = 0;
  let ordinal = 0;

  /** Frame by tag, role or class, unless it turns out to be prose. */
  const stripAs = (element: Element, at: number): number => {
    if (at === root || (root > 0 && at < root && root <= last[at]!)) {
      return KIND_NONE;
    }
    if (element.tagName === "body" || element.tagName === "html") {
      return KIND_NONE;
    }
    return kind[at]!;
  };

  const isDense = (block: number): boolean => {
    const chars = measures.ownChars[block]!;
    const link = measures.ownLink[block]!;
    return (
      chars > 0 &&
      (link > chars * limits.blockLinkDensity ||
        (link > 0 && measures.ownWords[block]! < limits.shortBlockWords))
    );
  };

  /** 0 = content, 1 = frame, 2 = widget. */
  const regionOfBlock = (): number => {
    if (structure > 0) return 1;
    if (widget > 0) return 2;
    if (root > 0) return inRoot > 0 ? 0 : 1;
    const block = blocks[blocks.length - 1];
    return block !== undefined && isDense(block) ? 1 : 0;
  };

  const boundary = () => {
    if (!contentOpen) content.push(" ");
    if (!frameOpen) frame.push(" ");
    contentOpen = true;
    frameOpen = true;
  };

  walk(
    body,
    (node) => {
      if (node.nodeName === "#text") {
        const region = regionOfBlock();
        const value = (node as TextNode).value;
        if (region === 0) {
          content.push(value);
          if (value) contentOpen = false;
        } else if (region === 1) {
          frame.push(value);
          if (value) frameOpen = false;
        }
        return;
      }
      if (!isElement(node)) return;
      readAttributes(node);
      if (hiddenAttr || isHiddenTag(node)) return false;

      ordinal += 1;
      const strip = stripAs(node, ordinal);
      let mark = 0;
      if (strip === KIND_STRUCTURE) {
        mark |= MARK_STRUCTURE;
        structure += 1;
      } else if (strip === KIND_WIDGET) {
        mark |= MARK_WIDGET;
        widget += 1;
      }
      if (ordinal === root) {
        mark |= MARK_ROOT;
        inRoot += 1;
      }
      if (!INLINE.has(node.tagName)) {
        mark |= MARK_BLOCK;
        blocks.push(ordinal);
        boundary();
      }
      marks.push(mark);
      deps.onElement?.(node, regionOfBlock() === 0);

      if (node.tagName === "a") {
        const href = attr(node, "href")?.trim();
        const link =
          href === undefined || href.startsWith("#")
            ? null
            : deps.resolveLink(href);
        if (link?.internal) {
          const region = regionOfBlock();
          if (region === 0) internalLinks += 1;
          else if (region === 1) frameInternalLinks += 1;
        }
        if (link && regionOfBlock() === 1) {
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
      if (mark & MARK_STRUCTURE) structure -= 1;
      if (mark & MARK_WIDGET) widget -= 1;
      if (mark & MARK_ROOT) inRoot -= 1;
      if (mark & MARK_BLOCK) {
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
    text: deps.keepText ? contentText : undefined,
  };
}
