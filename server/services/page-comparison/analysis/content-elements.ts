import type {
  DetailCollector,
  DocumentView,
} from "#server/services/crawl/extract-page-signals";
import {
  isElement,
  walk,
  type Element,
} from "#server/services/crawl/html-tree";

import { attrOf, parentOf, textOf, wordsOf, type Node } from "./dom";

export type ContentElementCounts = {
  images: number;
  imagesMissingAlt: number;
  videos: number;
  lists: number;
  tables: number;
  questionsAnswered: number;
};

const VIDEO_HOSTS = [
  "youtube.com",
  "youtube-nocookie.com",
  "youtu.be",
  "vimeo.com",
  "dailymotion.com",
  "wistia.com",
  "wistia.net",
  "loom.com",
];
const VIDEO_ELEMENTS = new Set(["video", "lite-youtube", "lite-vimeo"]);
const HEADING = /^h([1-4])$/;
const MIN_ANSWER_WORDS = 8;
const MIN_QUESTION_WORDS = 3;
const QUESTION_WORDS = new Set(
  "wie was warum wieso weshalb wann wo wer wen wem wessen welche welcher welches welchen welchem wieviel wie viele woher wohin wofür womit wodurch kann können darf muss soll ist sind gibt hat haben".split(
    " ",
  ),
);

const STATEMENT_SUBJECTS = new Set(
  "wir ich sie es uns man ihr du er mich".split(" "),
);

const TINY_IMAGE = 2;

function isTinyImage(element: Element): boolean {
  return ["width", "height"].some((name) => {
    const value = attrOf(element, name);
    if (value === undefined || !/^\s*\d+(\.\d+)?\s*(px)?\s*$/.test(value)) {
      return false;
    }
    return parseFloat(value) <= TINY_IMAGE;
  });
}

function childElements(element: Element): Element[] {
  return element.childNodes.filter(isElement);
}

function isLinkOnly(item: Element): boolean {
  const anchors: Element[] = [];
  walk(item, (node) => {
    if (isElement(node) && node.tagName === "a") anchors.push(node);
  });
  if (anchors.length === 0) return false;
  const all = textOf(item);
  const linked = anchors.map((anchor) => textOf(anchor)).join(" ");
  return all.replace(/\s+/g, "") === linked.replace(/\s+/g, "");
}

function countsAsList(list: Element): boolean {
  const items = childElements(list).filter((child) => child.tagName === "li");
  return items.length >= 2 && !items.every(isLinkOnly);
}

function countsAsTable(table: Element): boolean {
  const role = attrOf(table, "role")?.toLowerCase();
  if (role === "presentation" || role === "none") return false;
  let rows = 0;
  walk(table, (node) => {
    if (isElement(node) && node.tagName === "tr") rows += 1;
  });
  return rows >= 2;
}

function isQuestion(text: string): boolean {
  if (wordsOf(text) < MIN_QUESTION_WORDS) return false;
  if (text.endsWith("?")) return true;
  const [first = "", second = ""] = text
    .split(/\s+/)
    .map((word) => word.toLocaleLowerCase("de"));
  // "Was wir bieten", "Wer wir sind": statements, not questions.
  if (STATEMENT_SUBJECTS.has(second)) return false;
  return QUESTION_WORDS.has(first);
}

function nextElementSibling(node: Node): Element | null {
  const parent = parentOf(node);
  const siblings = parent && "childNodes" in parent ? parent.childNodes : [];
  const at = siblings.indexOf(node as never);
  for (let i = at + 1; i < siblings.length; i += 1) {
    const sibling = siblings[i]!;
    if (isElement(sibling)) return sibling;
  }
  return null;
}

function answerOf(heading: Element): Element | null {
  return (
    nextElementSibling(heading) ??
    (parentOf(heading) ? nextElementSibling(parentOf(heading)!) : null)
  );
}

export function createContentCollector(): {
  collector: Pick<DetailCollector, "onElement">;
  result(view: DocumentView): ContentElementCounts & {
    headings: { level: number; text: string }[];
  };
} {
  const seen = new WeakMap<Element, boolean>();
  const counts = {
    images: 0,
    imagesMissingAlt: 0,
    videos: 0,
    lists: 0,
    tables: 0,
    questionsAnswered: 0,
  };
  const headingElements: { element: Element; level: number }[] = [];
  const details: Element[] = [];

  const collector: Pick<DetailCollector, "onElement"> = {
    onElement(element, inContent) {
      seen.set(element, inContent);
      if (!inContent) return;
      const tag = element.tagName;
      if (tag === "img") {
        if (isTinyImage(element)) return;
        counts.images += 1;
        if (attrOf(element, "alt") === undefined) counts.imagesMissingAlt += 1;
      } else if (VIDEO_ELEMENTS.has(tag)) {
        counts.videos += 1;
      } else if (tag === "ul" || tag === "ol") {
        if (countsAsList(element)) counts.lists += 1;
      } else if (tag === "table") {
        if (countsAsTable(element)) counts.tables += 1;
      } else if (tag === "details") {
        details.push(element);
      } else {
        const level = HEADING.exec(tag)?.[1];
        if (level) headingElements.push({ element, level: Number(level) });
      }
    },
  };

  const inContentFromAncestors = (element: Element): boolean => {
    let node = parentOf(element);
    while (node) {
      if (isElement(node) && seen.has(node)) return seen.get(node)!;
      node = parentOf(node);
    }
    return false;
  };

  return {
    collector,
    result(view) {
      for (const element of view.elements) {
        if (element.tagName !== "iframe") continue;
        const src = attrOf(element, "src") ?? attrOf(element, "data-src");
        if (!src) continue;
        let host: string;
        try {
          host = new URL(src, view.base).hostname.toLowerCase();
        } catch {
          continue;
        }
        const isVideo = VIDEO_HOSTS.some(
          (domain) => host === domain || host.endsWith(`.${domain}`),
        );
        if (isVideo && inContentFromAncestors(element)) counts.videos += 1;
      }

      const headings = headingElements.map(({ element, level }) => ({
        level,
        text: textOf(element, 200),
      }));

      let answered = 0;
      for (const { element, level } of headingElements) {
        if (level < 2) continue;
        if (!isQuestion(textOf(element))) continue;
        const answer = answerOf(element);
        if (
          answer &&
          !/^h[1-6]$/.test(answer.tagName) &&
          wordsOf(textOf(answer)) >= MIN_ANSWER_WORDS
        ) {
          answered += 1;
        }
      }
      for (const element of details) {
        const summary = childElements(element).find(
          (child) => child.tagName === "summary",
        );
        if (!summary) continue;
        const question = textOf(summary);
        if (!isQuestion(question)) continue;
        if (wordsOf(textOf(element)) - wordsOf(question) >= MIN_ANSWER_WORDS) {
          answered += 1;
        }
      }
      return { ...counts, questionsAnswered: answered, headings };
    },
  };
}
