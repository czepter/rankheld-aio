import type { AiVisibilitySource } from "~~/shared/types/ai-visibility";

import type { AiParseResult, AiTaskInput } from "./types";

/** What the engines share: the task body and reading a markdown answer. */

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** The first result of the first task of a `task_get` answer. */
export function firstResult(payload: unknown): Record<string, unknown> | null {
  const tasks = isRecord(payload) ? payload.tasks : null;
  const task = Array.isArray(tasks) ? tasks[0] : null;
  const results = isRecord(task) ? task.result : null;
  const result = Array.isArray(results) ? results[0] : null;
  return isRecord(result) ? result : null;
}

/** A list of objects, or absent: the provider sends null for an empty list. */
export function isRecordList(value: unknown): boolean {
  return value == null || (Array.isArray(value) && value.every(isRecord));
}

/** Null or an empty list: nothing came with it. */
export function isEmptyList(value: unknown): boolean {
  return value == null || (Array.isArray(value) && value.length === 0);
}

export function baseTask(input: AiTaskInput): Record<string, unknown> {
  return {
    // The provider decodes `%##` and turns `+` into a space.
    keyword: input.question.replaceAll("%", "%25").replaceAll("+", "%2B"),
    location_code: input.locationCode,
    language_code: input.languageCode,
    tag: input.tag,
  };
}

// A link target: no spaces, one level of parentheses (Wikipedia titles).
const URL_PART = String.raw`((?:[^()\s]|\([^()\s]*\))*)(?:\s+"[^"]*")?`;
const IMAGE_RE = new RegExp(String.raw`!\[[^\]]*\]\(${URL_PART}\)`, "g");
/** A numbered citation, `[[1]](url)`. */
const CITATION_RE = new RegExp(String.raw`\[\[\d+\]\]\(${URL_PART}\)`, "g");
const LINK_RE = new RegExp(String.raw`\[([^[\]]*)\]\(${URL_PART}\)`, "g");

export type ReadOptions = {
  /** A link labelled with nothing but its own host is a source marker. */
  hostLabelIsCitation?: boolean;
};

function isHostOf(label: string, url: string): boolean {
  const bare = (value: string) => value.toLowerCase().replace(/^www\./, "");
  try {
    return bare(label.trim()) === bare(new URL(url).hostname);
  } catch {
    return false;
  }
}

/**
 * Markdown to the text a reader sees. Link targets are not part of it (a cited
 * address must not read as a mention); they are returned apart.
 */
export function readMarkdown(
  markdown: string,
  options: ReadOptions = {},
): {
  text: string;
  links: string[];
} {
  const links: string[] = [];
  const text = markdown
    .replace(IMAGE_RE, "")
    .replace(CITATION_RE, (_match, url: string) => {
      links.push(url);
      return "";
    })
    .replace(LINK_RE, (_match, label: string, url: string) => {
      links.push(url);
      return options.hostLabelIsCitation && isHostOf(label, url) ? "" : label;
    })
    .replace(/\\([\\`*_{}[\]()#+\-.!|>~])/g, "$1")
    .trim();
  return { text, links };
}

// Images and ads are not links the answer gives.
const SKIPPED_KEYS = new Set(["image_url", "thumbnail"]);
const AD_TYPE_RE = /(^|_)(ad|paid)(_|$)/;

/** Every `url` of the answer elements, and their `references`. */
export function collectFromItems(items: unknown): {
  links: string[];
  references: AiVisibilitySource[];
} {
  const links: string[] = [];
  const references: AiVisibilitySource[] = [];
  const walk = (value: unknown, key: string): void => {
    if (Array.isArray(value)) {
      for (const entry of value) walk(entry, key);
      return;
    }
    if (!isRecord(value)) return;
    if (AD_TYPE_RE.test(asString(value.type))) return;
    const url = asString(value.url);
    if (url) {
      links.push(url);
      if (key === "references") references.push(readSource(value));
    }
    for (const [childKey, child] of Object.entries(value)) {
      if (!SKIPPED_KEYS.has(childKey)) walk(child, childKey);
    }
  };
  walk(items, "items");
  return { links, references };
}

export function readSource(value: unknown): AiVisibilitySource {
  const record = isRecord(value) ? value : {};
  return {
    url: asString(record.url),
    title: asString(record.title),
    domain: asString(record.domain),
  };
}

export function answerResult(
  markdown: string,
  sources: AiVisibilitySource[],
  links: string[],
  options: ReadOptions = {},
): AiParseResult {
  const read = readMarkdown(markdown, options);
  if (!read.text) return { kind: "no_answer" };
  const unique = new Map(
    sources.filter((source) => source.url).map((s) => [s.url, s]),
  );
  return {
    kind: "answer",
    answerText: read.text,
    sources: [...unique.values()],
    links: [...new Set([...read.links, ...links])],
  };
}

/**
 * The two LLM scrapers answer in the same shape: `markdown` and `sources`. A
 * null `markdown` is no answer only when no items came with it.
 */
export function parseScraperResult(
  payload: unknown,
  options: ReadOptions = {},
): AiParseResult {
  const result = firstResult(payload);
  if (!result || !isRecordList(result.items)) return { kind: "malformed" };
  if (!isRecordList(result.sources)) return { kind: "malformed" };
  const { markdown } = result;
  if (markdown === null && isEmptyList(result.items)) {
    return { kind: "no_answer" };
  }
  if (typeof markdown !== "string") return { kind: "malformed" };
  // `search_results` are what the model looked at, not what it cited.
  const sources = Array.isArray(result.sources)
    ? result.sources.map(readSource)
    : [];
  return answerResult(
    markdown,
    sources,
    collectFromItems(result.items).links,
    options,
  );
}
