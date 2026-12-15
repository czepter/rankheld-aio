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
} from "#server/services/crawl/html-tree";

export type { Element, Node };

export const attrOf = attr;

/** Visible text with an image counting as its `alt`, collapsed and cut at `max`. */
export function textOf(node: Node, max?: number): string {
  const parts: string[] = [];
  const boundary = (current: Node) => {
    if (isElement(current) && !INLINE.has(current.tagName)) parts.push(" ");
  };
  walk(
    node,
    (current) => {
      if (current.nodeName === "#text") {
        parts.push((current as TextNode).value);
        return;
      }
      if (!isElement(current)) return;
      if (
        NOT_VISIBLE.has(current.tagName) ||
        attr(current, "hidden") !== undefined
      ) {
        return false;
      }
      if (current.tagName === "img")
        parts.push(` ${attr(current, "alt") ?? ""} `);
      if (current.tagName === "br") parts.push(" ");
      boundary(current);
    },
    boundary,
  );
  const text = collapse(parts.join(""));
  if (max === undefined || text.length <= max) return text;
  const last = text.charCodeAt(max - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max);
}

export function wordsOf(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

export function parentOf(node: Node): Node | null {
  return "parentNode" in node ? node.parentNode : null;
}
