/**
 * What an `ai_overview` block of a DataForSEO payload says: the answer in
 * sections, and for every cited page the passage the answer was built from.
 * The wording is kept in full, only markup is removed. Every access is
 * guarded; an unexpected shape yields nothing.
 */
import type { SerpAiOverviewSection } from "~~/shared/types/serp-rankings";

type Entry = Record<string, unknown>;

export type AiOverviewCitation = { entry: Entry; passage: string | null };

function isEntry(value: unknown): value is Entry {
  return typeof value === "object" && value !== null;
}

function entries(value: unknown): Entry[] {
  return Array.isArray(value) ? value.filter(isEntry) : [];
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function plainText(value: string): string {
  return value
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[\[\d+\]\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*|__|`/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** The element and, for an expandable one, its components. */
function withComponents(element: Entry): Entry[] {
  return [element, ...entries(element.components)];
}

function nestedReferences(block: Entry): Entry[] {
  return entries(block.items)
    .flatMap(withComponents)
    .flatMap((part) => entries(part.references));
}

/**
 * Cited pages in citation order: the block's own reference list and linked
 * elements first, then pages that only a single section names.
 */
export function aiOverviewCitations(block: Entry): AiOverviewCitation[] {
  const listed = [...entries(block.references), ...entries(block.items)];
  const nested = nestedReferences(block);

  const passages = new Map<string, string>();
  for (const reference of [...entries(block.references), ...nested]) {
    const url = text(reference.url);
    const passage = plainText(text(reference.text));
    if (url && passage && !passages.has(url)) {
      passages.set(url, passage);
    }
  }

  const seen = new Set(listed.map((entry) => text(entry.url)));
  const extra = nested.filter((reference) => {
    const url = text(reference.url);
    if (!url || seen.has(url)) return false;
    seen.add(url);
    return true;
  });

  return [...listed, ...extra].map((entry) => ({
    entry,
    passage: passages.get(text(entry.url)) ?? null,
  }));
}

function tableText(element: Entry): string {
  if (!isEntry(element.table)) return "";
  const { table_header: header, table_content: content } = element.table;
  const rows = [header, ...(Array.isArray(content) ? content : [])];
  return rows
    .filter(Array.isArray)
    .map((row) => row.map(text).filter(Boolean).join(" · "))
    .filter(Boolean)
    .join("\n");
}

function toSection(part: Entry): SerpAiOverviewSection | null {
  const body =
    plainText(text(part.text)) ||
    tableText(part) ||
    plainText(text(part.markdown));
  if (!body) return null;
  const urls = entries(part.references)
    .map((reference) => text(reference.url))
    .filter(Boolean);
  return {
    title: plainText(text(part.title)) || null,
    text: body,
    sourceUrls: [...new Set(urls)],
  };
}

export function aiOverviewSections(block: Entry): SerpAiOverviewSection[] {
  const sections = entries(block.items)
    // A video entry is a linked page, not part of the answer.
    .filter((element) => element.type !== "ai_overview_video_element")
    .flatMap(withComponents)
    .flatMap((part) => toSection(part) ?? []);

  if (sections.length === 0) {
    const whole = plainText(text(block.markdown));
    if (whole) {
      return [{ title: null, text: whole, sourceUrls: [] }];
    }
  }
  return sections;
}
