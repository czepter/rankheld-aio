import { z } from "zod";

import type { AnnotationRow } from "#server/repositories/annotation.repo";
import { isoDate } from "#server/services/annotations/window";
import {
  MEASURE_PRIORITIES,
  MEASURE_STATUSES,
  type MeasureDto,
  type MeasureEffect,
  type MeasureEvidence,
  type MeasurePriority,
  type MeasureStatus,
} from "~~/shared/types/measures";
import { SCORE_AREA_KEYS } from "~~/shared/types/page-comparison";

/*
 * A measure is stored as a note: title and description share the `note`
 * column, the title is the first line. The columns are free text, because the
 * MCP tools write them too, so everything read here is checked, never trusted.
 */

/** The first line is the title, the rest the description. */
export function splitMeasureNote(note: string): {
  title: string;
  description: string;
} {
  const text = note.replace(/\r\n?/g, "\n").trimStart();
  const newline = text.indexOf("\n");
  if (newline === -1) return { title: text.trim(), description: "" };
  return {
    title: text.slice(0, newline).trim(),
    description: text.slice(newline + 1).trim(),
  };
}

export const joinMeasureNote = (title: string, description: string) =>
  description ? `${title}\n${description}` : title;

/** A status the interface does not know reads as planned. */
export function readMeasureStatus(value: string | null): MeasureStatus {
  return (MEASURE_STATUSES as readonly string[]).includes(value ?? "")
    ? (value as MeasureStatus)
    : "planned";
}

export function readMeasurePriority(
  value: string | null,
): MeasurePriority | null {
  return (MEASURE_PRIORITIES as readonly string[]).includes(value ?? "")
    ? (value as MeasurePriority)
    : null;
}

const findingValueSchema = z.union([
  z.number(),
  z.string(),
  z.boolean(),
  z.null(),
  z.object({ matched: z.number(), total: z.number() }),
]);

export const measureEvidenceSchema = z.object({
  source: z.literal("page_comparison"),
  comparisonId: z.string(),
  trackedKeywordId: z.string(),
  gapKey: z.string(),
  area: z.enum(SCORE_AREA_KEYS),
  comparedAt: z.string(),
  pages: z.array(z.object({ domain: z.string(), rank: z.number().nullable() })),
  values: z.array(findingValueSchema),
  ownWorse: z.boolean().optional(),
}) satisfies z.ZodType<MeasureEvidence>;

/** Evidence written by an MCP client may be anything; what does not fit is none. */
export function readMeasureEvidence(value: unknown): MeasureEvidence | null {
  const parsed = measureEvidenceSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** Trimmed and without duplicates. Links are not split: a page url can hold a comma. */
export function normalizeMeasureLinks(value: readonly string[]): string[] {
  return Array.from(
    new Set(value.map((item) => item.trim()).filter((item) => item !== "")),
  ).slice(0, 50);
}

/** What the stored row says about the day, all in UTC. */
export const dayOf = (value: Date | string) => isoDate(value).slice(0, 10);

export function toMeasureDto(input: {
  row: AnnotationRow;
  keywords: readonly string[];
  pages: readonly string[];
  /** Cuid of the tracked keyword, by the keyword text as it is linked. */
  trackedIds: ReadonlyMap<string, string>;
  /** Cuid of the known page, by url. */
  pageIds: ReadonlyMap<string, string>;
  effect: MeasureEffect | null;
}): MeasureDto {
  const { row } = input;
  const status = readMeasureStatus(row.status);
  const { title, description } = splitMeasureNote(row.note);

  return {
    id: row.cuid,
    title,
    description,
    status,
    priority: readMeasurePriority(row.priority),
    keywords: input.keywords.map((text) => ({
      text,
      trackedId: input.trackedIds.get(text) ?? null,
    })),
    pages: input.pages.map((url) => ({
      url,
      pageId: input.pageIds.get(url) ?? null,
    })),
    createdAt: isoDate(row.createdAt),
    updatedAt: isoDate(row.updatedAt),
    doneOn: status === "done" ? row.date : null,
    evidence: readMeasureEvidence(row.evidence),
    effect: status === "done" ? input.effect : null,
  };
}
