// What is kept of a Lighthouse result beyond its metrics: the audits a page
// failed, with what fixing each would save, and the result itself without its
// screenshots.

import { gzipSync } from "node:zlib";

import {
  LIGHTHOUSE_CATEGORIES,
  type LighthouseCategory,
  type LighthouseFailedAudit,
} from "~~/shared/types/lighthouse";

/** An audit below this score counts as failed, as in Lighthouse's own report. */
export const PASS_SCORE = 0.9;

/** Informative, manual and not-applicable audits are not failures. */
const COUNTED_DISPLAY_MODES = new Set(["numeric", "binary", "metricSavings"]);

/** Audits that hold images, the bulk of a result. */
const SCREENSHOT_AUDITS = [
  "screenshot-thumbnails",
  "final-screenshot",
  "full-page-screenshot",
];

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

const numberOrNull = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

/** The result itself, whether or not it is wrapped in `data`. */
function resultOf(response: unknown): Record<string, unknown> | undefined {
  const envelope = asRecord(response);
  return asRecord(envelope?.data) ?? envelope;
}

export function lighthouseVersionOf(response: unknown): string | null {
  const version = resultOf(response)?.lighthouseVersion;
  return typeof version === "string" && version ? version : null;
}

/**
 * Which category an audit is read under: the first of the four that refers to
 * it, in their usual order. The audits that are the metrics themselves are
 * left out; the metrics are shown as numbers.
 */
function categoryOf(
  categories: Record<string, unknown> | undefined,
): Map<string, LighthouseCategory> {
  const byAudit = new Map<string, LighthouseCategory>();
  for (const id of LIGHTHOUSE_CATEGORIES) {
    const refs = asRecord(categories?.[id])?.auditRefs;
    if (!Array.isArray(refs)) continue;
    for (const ref of refs) {
      const { id: auditId, group } = asRecord(ref) ?? {};
      if (typeof auditId !== "string" || group === "metrics") continue;
      if (!byAudit.has(auditId)) byAudit.set(auditId, id);
    }
  }
  return byAudit;
}

function metricSavings(value: unknown): Record<string, number> | null {
  const record = asRecord(value);
  if (!record) return null;
  const entries = Object.entries(record).filter(
    (entry): entry is [string, number] => numberOrNull(entry[1]) !== null,
  );
  return entries.length > 0 ? Object.fromEntries(entries) : null;
}

/** Larger savings first; an audit without any after those that have some. */
function bySavings(a: LighthouseFailedAudit, b: LighthouseFailedAudit) {
  return (
    (b.savingsMs ?? -1) - (a.savingsMs ?? -1) ||
    (b.savingsBytes ?? -1) - (a.savingsBytes ?? -1) ||
    a.id.localeCompare(b.id)
  );
}

/**
 * The audits of a result that did not pass, grouped by category and, within a
 * category, by what fixing them would save. Savings are taken where the audit
 * has them and are `null` otherwise.
 */
export function extractFailedAudits(
  response: unknown,
): LighthouseFailedAudit[] {
  const root = resultOf(response);
  const audits = asRecord(root?.audits);
  if (!audits) return [];
  const categoryByAudit = categoryOf(asRecord(root?.categories));

  const failed: LighthouseFailedAudit[] = [];
  for (const [id, value] of Object.entries(audits)) {
    const audit = asRecord(value);
    const category = categoryByAudit.get(id);
    if (!audit || !category) continue;

    const score = numberOrNull(audit.score);
    if (score === null || score >= PASS_SCORE) continue;
    if (!COUNTED_DISPLAY_MODES.has(String(audit.scoreDisplayMode))) continue;

    const details = asRecord(audit.details);
    failed.push({
      id,
      category,
      title: typeof audit.title === "string" ? audit.title : id,
      description:
        typeof audit.description === "string" ? audit.description : "",
      score,
      displayValue:
        typeof audit.displayValue === "string" ? audit.displayValue : null,
      savingsMs: numberOrNull(details?.overallSavingsMs),
      savingsBytes: numberOrNull(details?.overallSavingsBytes),
      metricSavings: metricSavings(audit.metricSavings),
    });
  }

  return failed.sort(
    (a, b) =>
      LIGHTHOUSE_CATEGORIES.indexOf(a.category) -
        LIGHTHOUSE_CATEGORIES.indexOf(b.category) || bySavings(a, b),
  );
}

/** The result without the audits that hold screenshots. */
export function withoutScreenshots(response: unknown): unknown {
  const envelope = asRecord(response);
  if (!envelope) return response;
  const { data } = envelope;
  const wrapped = asRecord(data);
  const source = wrapped ?? envelope;

  const { fullPageScreenshot: _screenshot, audits, ...rest } = source;
  const kept = Object.fromEntries(
    Object.entries(asRecord(audits) ?? {}).filter(
      ([id]) => !SCREENSHOT_AUDITS.includes(id),
    ),
  );
  const slim = { ...rest, audits: kept };
  return wrapped ? { ...envelope, data: slim } : slim;
}

/** What is stored for a run that belongs to an audit run. */
export function compressPayload(response: unknown): Buffer {
  return gzipSync(Buffer.from(JSON.stringify(withoutScreenshots(response))));
}
