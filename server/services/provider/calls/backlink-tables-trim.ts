import { cleanForeignText } from "~~/shared/utils/foreign-content";

/**
 * Trims a paid answer to the fields the tables read, before the gateway stores
 * it (the `refine` step of the call definitions). The cache takes at most
 * 5 MB per answer (`CACHE_MAX_PAYLOAD_BYTES`); an answer above it is returned
 * but not stored, and a table that cannot be read again from the cache cannot
 * be reopened or exported without paying twice. A block of 1,000 links with
 * their context text, anchor lists and ranked-keyword counts is several MB; the
 * same block reduced to the 18 fields of a row is a fraction of it.
 *
 * The trim also makes the stored JSON safe for the database: a NUL byte or a
 * lone surrogate in a foreign page's text would make the `jsonb` insert fail
 * after the provider was paid.
 *
 * Pure. The result has the shape of the provider's answer, so the parsers read
 * a trimmed and a raw payload alike.
 */

/** Longest stored text per field, in UTF-8 bytes. Foreign text is cut here and nowhere else. */
export const STORED_TEXT_LIMITS = {
  address: 2_048,
  anchor: 1_024,
  title: 512,
  domain: 255,
  token: 4_096,
  small: 64,
} as const;

/** Below this the trimmed answer is kept as it is; above it a second, stricter pass runs. */
const TRIMMED_BUDGET_BYTES = 4 * 1024 * 1024;

type Limits = Record<keyof typeof STORED_TEXT_LIMITS, number>;

const STRICT_LIMITS: Limits = {
  address: 512,
  anchor: 256,
  title: 128,
  domain: 255,
  token: 4_096,
  small: 32,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Text cleaned for storage and cut to `maxBytes` of UTF-8 without splitting a character. */
export function clampText(
  value: unknown,
  maxBytes: number,
): string | undefined {
  if (typeof value !== "string") return undefined;
  const cleaned = cleanForeignText(value);
  if (Buffer.byteLength(cleaned) <= maxBytes) return cleaned;
  const cut = Buffer.from(cleaned).subarray(0, maxBytes).toString("utf8");
  // A cut inside a character leaves a replacement character at the end.
  return cut.replace(/�+$/, "");
}

function put(
  out: Record<string, unknown>,
  key: string,
  value: unknown,
  maxBytes?: number,
): void {
  if (maxBytes !== undefined) {
    const text = clampText(value, maxBytes);
    if (text !== undefined) out[key] = text;
    return;
  }
  if (
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  ) {
    out[key] = value;
  }
}

/**
 * An address. One that does not fit ends in "…" and is marked `<key>_cut`: it
 * is shown and exported as cut and never becomes a link.
 */
function putAddress(
  out: Record<string, unknown>,
  key: string,
  value: unknown,
  maxBytes: number,
): void {
  if (typeof value !== "string") return;
  const cleaned = cleanForeignText(value);
  if (Buffer.byteLength(cleaned) <= maxBytes) {
    out[key] = cleaned;
    return;
  }
  // "…" takes 3 bytes.
  out[key] = `${clampText(cleaned, maxBytes - 3)}…`;
  out[`${key}_cut`] = true;
}

function pickLink(item: Record<string, unknown>, l: Limits) {
  const out: Record<string, unknown> = {};
  put(out, "domain_from", item.domain_from, l.domain);
  putAddress(out, "url_from", item.url_from, l.address);
  put(out, "page_from_title", item.page_from_title, l.title);
  putAddress(out, "url_to", item.url_to, l.address);
  put(out, "anchor", item.anchor, l.anchor);
  put(out, "dofollow", item.dofollow);
  if (Array.isArray(item.attributes)) {
    out.attributes = item.attributes
      .slice(0, 8)
      .map((attribute) => clampText(attribute, l.small))
      .filter((attribute): attribute is string => attribute !== undefined);
  }
  for (const key of [
    "is_new",
    "is_lost",
    "is_broken",
    "links_count",
    "group_count",
    "page_from_rank",
    "domain_from_rank",
    "backlink_spam_score",
    "rank",
  ]) {
    put(out, key, item[key]);
  }
  put(out, "first_seen", item.first_seen, l.small);
  put(out, "last_seen", item.last_seen, l.small);
  return out;
}

function pickDomain(item: Record<string, unknown>, l: Limits) {
  const out: Record<string, unknown> = {};
  put(out, "domain", item.domain, l.domain);
  for (const key of [
    "backlinks",
    "referring_pages",
    "rank",
    "backlinks_spam_score",
    "broken_backlinks",
    "broken_pages",
  ]) {
    put(out, key, item[key]);
  }
  put(out, "first_seen", item.first_seen, l.small);
  return out;
}

function pickPage(item: Record<string, unknown>, l: Limits) {
  const out: Record<string, unknown> = {};
  putAddress(out, "page", item.page, l.address);
  put(out, "status_code", item.status_code);
  const summary = isRecord(item.page_summary) ? item.page_summary : {};
  const kept: Record<string, unknown> = {};
  for (const key of [
    "backlinks",
    "referring_domains",
    "rank",
    "broken_backlinks",
  ]) {
    put(kept, key, summary[key]);
  }
  put(kept, "first_seen", summary.first_seen, l.small);
  out.page_summary = kept;
  return out;
}

export type TrimKind = "links" | "referring_domains" | "pages";

const PICK = {
  links: pickLink,
  referring_domains: pickDomain,
  pages: pickPage,
} as const;

function trimWith(payload: unknown, kind: TrimKind, l: Limits): unknown {
  if (!isRecord(payload) || !Array.isArray(payload.tasks)) return payload;
  const pick = PICK[kind];
  return {
    status_code: payload.status_code,
    cost: payload.cost,
    tasks: payload.tasks.map((task) => {
      if (!isRecord(task)) return task;
      return {
        id: task.id,
        status_code: task.status_code,
        status_message: clampText(task.status_message, 256),
        cost: task.cost,
        result: Array.isArray(task.result)
          ? task.result.map((entry) => {
              if (!isRecord(entry)) return entry;
              const token = clampText(
                entry.search_after_token,
                STORED_TEXT_LIMITS.token,
              );
              return {
                target: clampText(entry.target, l.address),
                total_count: entry.total_count,
                items_count: entry.items_count,
                // A token cut short is worse than none: the next block would fail.
                ...(token !== undefined &&
                token === cleanForeignText(String(entry.search_after_token))
                  ? { search_after_token: token }
                  : {}),
                items: Array.isArray(entry.items)
                  ? entry.items.filter(isRecord).map((item) => pick(item, l))
                  : entry.items,
              };
            })
          : task.result,
      };
    }),
  };
}

export function trimTablePayload(payload: unknown, kind: TrimKind): unknown {
  const first = trimWith(payload, kind, STORED_TEXT_LIMITS);
  if (Buffer.byteLength(JSON.stringify(first)) <= TRIMMED_BUDGET_BYTES) {
    return first;
  }
  return trimWith(payload, kind, STRICT_LIMITS);
}
