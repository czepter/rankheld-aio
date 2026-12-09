// Small helpers over the parse5 tree, shared by the signal extractor and the
// main-content reader.

// Types only: parsing stays in `extract-page-signals.ts`, the one module that
// imports the parser.
type Tree = import("parse5").DefaultTreeAdapterTypes.Node;

export type Node = Tree;
export type Element = import("parse5").DefaultTreeAdapterTypes.Element;
export type TextNode = import("parse5").DefaultTreeAdapterTypes.TextNode;

/** Matches only what has to change: most whitespace is a single space already. */
export const UNCOLLAPSED = /\s{2,}|[^\S ]/g;

export function collapse(value: string): string {
  return value.replace(UNCOLLAPSED, " ").trim();
}

export function attr(element: Element, name: string): string | undefined {
  return element.attrs.find((a) => a.name === name)?.value;
}

export function isElement(node: Node): node is Element {
  return "tagName" in node;
}

/**
 * Depth first, in document order, without recursion. `enter` returning `false`
 * skips the element's children (and its `leave`); `<template>` content is never
 * visited.
 */
export function walk(
  root: Node,
  enter: (node: Node) => unknown,
  leave?: (node: Node) => void,
): void {
  const stack: { node: Node; leaving: boolean }[] = [
    { node: root, leaving: false },
  ];
  while (stack.length > 0) {
    const { node, leaving } = stack.pop()!;
    if (leaving) {
      leave!(node);
      continue;
    }
    if (enter(node) === false) continue;
    if (leave) stack.push({ node, leaving: true });
    if ("childNodes" in node) {
      for (let i = node.childNodes.length - 1; i >= 0; i--) {
        stack.push({ node: node.childNodes[i]!, leaving: false });
      }
    }
  }
}

/** Elements whose text runs on with the text around them. */
export const INLINE = new Set(
  (
    "a abbr b bdi bdo cite code data del dfn em font i ins kbd mark q rp rt " +
    "ruby s samp small span strong sub sup time u var wbr"
  ).split(" "),
);

export const NOT_VISIBLE = new Set([
  "script",
  "style",
  "noscript",
  "template",
  "svg",
  "iframe",
]);
