import { domainToASCII } from "node:url";

import type {
  SerpFeatureFlag,
  SerpAiOverviewSection,
  SerpFeatureItem,
  SerpResultItem,
  SerpSitelink,
} from "~~/shared/types/serp-rankings";
import { aiOverviewCitations, aiOverviewSections } from "./ai-overview-payload";
import type {
  KeywordVolumeProvider,
  SerpFetchInput,
  SerpProvider,
  SerpResult,
  SerpTaskPost,
  RejectedVolumeGroup,
  VolumeDatasetStatus,
  VolumeFetchInput,
  VolumeResult,
  VolumeTaskPost,
} from "./provider";
import {
  isSerpKeywordDevice,
  normalizeSerpKeyword,
  type SerpKeywordUnit,
} from "~~/shared/utils/serp-keyword-normalize";
import { componentLogger } from "#server/infra/logger";
import {
  dataForSeoRequest,
  readDataForSeoConfig,
} from "#server/infra/provider/dataforseo-http";
import { toProviderError } from "#server/services/provider/transport-errors";

const log = componentLogger("serp");

/**
 * DataForSEO backend: the body builders and parsers of the vendor. Rank
 * tracking uses the standard queue + postback. Live (synchronous) calls exist
 * only behind the provider gateway (`server/services/provider`, ADR-010), which
 * uses the builders and parsers below. Every request, queued or live, is sent
 * through `server/infra/provider/dataforseo-http.ts`, the one place that holds
 * the credentials; the class in this file never touches `fetch` itself.
 */

export const SERP_TASK_POST_PATH = "/v3/serp/google/organic/task_post";
export const SERP_LIVE_PATH = "/v3/serp/google/organic/live/advanced";
export const VOLUME_TASK_POST_PATH =
  "/v3/keywords_data/google_ads/search_volume/task_post";
export const VOLUME_STATUS_PATH = "/v3/keywords_data/google_ads/status";
const SERP_TASKS_READY_PATH = "/v3/serp/google/organic/tasks_ready";
const SERP_TASK_GET_PATH = "/v3/serp/google/organic/task_get/advanced";
const VOLUME_TASKS_READY_PATH =
  "/v3/keywords_data/google_ads/search_volume/tasks_ready";
const VOLUME_TASK_GET_PATH =
  "/v3/keywords_data/google_ads/search_volume/task_get";
const GOTO_CONVERTER_PATH = "/v3/appendix/goto_url_converter";
const GOTO_HOST = "https://google.com";
const GOTO_CONVERTER_BATCH = 100;

// Marker in a `checks` array: the poisoned-SERP check replaced this result
// (or the whole page) with the one from Google's Web mode.
const FROM_WEB_CHECK = "from_web";

// DataForSEO item `type` → our feature flag. Types absent here (organic) are
// not treated as SERP features.
const FEATURE_TYPE_MAP: Record<string, SerpFeatureFlag> = {
  featured_snippet: "featured_snippet",
  people_also_ask: "people_also_ask",
  local_pack: "local_pack",
  map: "map",
  knowledge_graph: "knowledge_graph",
  images: "images",
  video: "video",
  shopping: "shopping",
  top_stories: "top_stories",
  related_searches: "related_searches",
  ai_overview: "ai_overview",
  compare_sites: "compare_sites",
  paid: "paid",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asNumberOrNull(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map(asString).filter((s) => s.length > 0);
}

/**
 * Non-organic block types we extract owner/position data from (beyond the
 * bare presence flag in FEATURE_TYPE_MAP). `related_searches` entries are
 * suggestion chips with no owner domain: they carry the query text as `title`
 * and never count as owned or as a competitor hit.
 */
const FEATURE_ITEM_BLOCK_TYPES = new Set<SerpFeatureFlag>([
  "local_pack",
  "images",
  "video",
  "shopping",
  "top_stories",
  "knowledge_graph",
  "people_also_ask",
  "ai_overview",
  "compare_sites",
  "related_searches",
  "paid",
]);

// google.<tld>, two-part endings (google.co.uk, google.com.au) included, with
// or without a subdomain. google.example.com does not match.
const GOOGLE_HOST_RE =
  /(?:^|\.)google\.(?:[a-z]{2,3}|(?:co|com)\.[a-z]{2})\.?$/;

// A compare_sites `source` that reads as a hostname. Truncated values (…) and
// free text such as "Keine Website gefunden" do not match.
const HOSTNAME_LIKE_RE = /^(?:[^\s/?#.…]+\.)+[^\s/?#.…0-9]{2,}$/;

function parseUrlOrNull(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function stripWww(hostname: string): string {
  return hostname.toLowerCase().replace(/^www\./, "");
}

/** For values that stand in for a Google link: never answers with Google. */
function nonGoogleHostOrNull(hostname: string): string | null {
  return hostname && !GOOGLE_HOST_RE.test(hostname) ? hostname : null;
}

function hostFromSource(source: unknown): string | null {
  const value = asString(source).trim().toLowerCase();
  return HOSTNAME_LIKE_RE.test(value)
    ? nonGoogleHostOrNull(stripWww(value))
    : null;
}

function hostFromRedirectParams(url: URL): string | null {
  for (const name of ["q", "url"]) {
    const target = parseUrlOrNull(url.searchParams.get(name) ?? "");
    if (target?.hostname) {
      return nonGoogleHostOrNull(stripWww(target.hostname));
    }
  }
  return null;
}

/**
 * The domain of one compare_sites entry, derived from its link. The API's own
 * `domain` is never read: it says google.com for redirect and search links.
 * Never returns a Google host. Pure.
 */
export function compareSitesDomain(
  entry: Readonly<Record<string, unknown>>,
): string | null {
  const raw = asString(entry.url);
  // A goto link may arrive relative, which `new URL` alone would reject.
  const url = parseUrlOrNull(
    raw.startsWith("/") && isGotoUrl(raw) ? `${GOTO_HOST}${raw}` : raw,
  );
  if (!url) return null;
  const host = url.hostname.toLowerCase();
  if (!GOOGLE_HOST_RE.test(host)) return stripWww(host) || null;
  if (url.pathname === "/goto") return hostFromSource(entry.source);
  if (url.pathname === "/url") return hostFromRedirectParams(url);
  return null;
}

/**
 * One nested entry (or the block itself, for knowledge_graph and local_pack)
 * → a SerpFeatureItem, or null when it carries nothing to attribute.
 *
 * By default an entry needs a url or domain to be worth keeping. local_pack
 * passes `requireUrlOrDomain: false`: DataForSEO frequently returns a local
 * business with neither (no captured website, just a Google Business
 * Profile) — those are often the smallest, most locally-relevant
 * competitors, and dropping them defeats the point of showing local_pack at
 * all. A title or Google's own client id (`cid`) is enough identity to show
 * something.
 */
function toFeatureItem(
  type: SerpFeatureFlag,
  rank: number | null,
  entry: Record<string, unknown>,
  blockRankAbsolute: number | null,
  requireUrlOrDomain: boolean = true,
): SerpFeatureItem | null {
  const url = asString(entry.url) || asString(entry.website) || null;
  // Image entries name only the page; without its host they would never count
  // as ours or a competitor's.
  const domain =
    asString(entry.domain) ||
    nonGoogleHostOrNull(parseUrlOrNull(url ?? "")?.hostname ?? "");
  const title = asString(entry.title) || null;
  const cid = asString(entry.cid) || null;

  if (requireUrlOrDomain) {
    if (!url && !domain) return null;
  } else if (!title && !cid) {
    return null;
  }

  const ratingValue = isRecord(entry.rating)
    ? asNumberOrNull(entry.rating.value)
    : null;
  const ratingVotes = isRecord(entry.rating)
    ? asNumberOrNull(entry.rating.votes_count)
    : null;

  return {
    type,
    rank,
    domain,
    url,
    title,
    blockRankAbsolute,
    // Both-or-nothing: a rating without a vote count (or vice versa) isn't
    // a usable signal, so it collapses to null rather than a half-filled
    // object the UI would have to guard against separately.
    rating:
      ratingValue !== null && ratingVotes !== null
        ? { value: ratingValue, votesCount: ratingVotes }
        : null,
    phone: asString(entry.phone) || null,
    cid,
  };
}

/**
 * Flatten a non-organic block's nested entries into SerpFeatureItem rows.
 * Field names follow DataForSEO's documented Advanced SERP schema; every
 * access is guarded (isRecord/Array.isArray) so an unexpected shape yields
 * an empty array rather than throwing — validate against a real captured
 * payload (raw_storage_key) before depending on ownership data in the UI.
 *
 * Like organic items, every block in `items[]` carries its own
 * `rank_absolute` (page position including all SERP blocks) — read once per
 * block and stamped onto every item the block produces, since `rank` here is
 * only the item's index within its own block, not a page position.
 */
function parseFeatureItems(
  type: SerpFeatureFlag,
  rawItem: Record<string, unknown>,
): SerpFeatureItem[] {
  const blockRankAbsolute = asNumberOrNull(rawItem.rank_absolute);

  if (type === "knowledge_graph") {
    const item = toFeatureItem(type, 1, rawItem, blockRankAbsolute);
    return item ? [item] : [];
  }

  // people_also_ask: one item per question. The question text is `title` of
  // the question entry; the first expanded_element source (when there is one)
  // supplies domain/url/title, otherwise those stay null. The answer text and
  // the answer's headline of that element ride along, and any further sources
  // are kept in `otherSources`. Google only opens questions the request asked
  // to click (people_also_ask_click_depth), so most rows carry no source.
  if (type === "people_also_ask") {
    if (!Array.isArray(rawItem.items)) return [];
    const out: SerpFeatureItem[] = [];
    rawItem.items.forEach((question, index) => {
      if (!isRecord(question)) return;
      const questionText = asString(question.title) || null;
      const expanded = Array.isArray(question.expanded_element)
        ? question.expanded_element.filter(isRecord)
        : [];
      const [first, ...rest] = expanded;
      const sourceItem = first
        ? toFeatureItem(type, index + 1, first, blockRankAbsolute)
        : null;
      const description = first ? asString(first.description) || null : null;
      const featuredTitle = first
        ? asString(first.featured_title) || null
        : null;
      if (!sourceItem && !questionText) return;
      const otherSources = rest.flatMap((entry) => {
        const other = toFeatureItem(type, null, entry, blockRankAbsolute);
        return other
          ? [
              {
                domain: other.domain,
                url: other.url,
                title: other.title,
                description: asString(entry.description) || null,
                featuredTitle: asString(entry.featured_title) || null,
              },
            ]
          : [];
      });
      const base: SerpFeatureItem = sourceItem
        ? { ...sourceItem, question: questionText }
        : {
            type,
            rank: index + 1,
            domain: null,
            url: null,
            title: null,
            blockRankAbsolute,
            rating: null,
            phone: null,
            cid: null,
            question: questionText,
          };
      out.push({
        ...base,
        ...(description ? { description } : {}),
        ...(featuredTitle ? { featuredTitle } : {}),
        ...(otherSources.length > 0 ? { otherSources } : {}),
      });
    });
    return out;
  }

  // related_searches: the block's `items` are plain query strings in the
  // Advanced schema; objects with a `title` are accepted defensively.
  if (type === "related_searches") {
    if (!Array.isArray(rawItem.items)) return [];
    const out: SerpFeatureItem[] = [];
    rawItem.items.forEach((entry, index) => {
      const text = isRecord(entry) ? asString(entry.title) : asString(entry);
      if (!text) return;
      out.push({
        type,
        rank: index + 1,
        domain: null,
        url: null,
        title: text,
        blockRankAbsolute,
        rating: null,
        phone: null,
        cid: null,
      });
    });
    return out;
  }

  // paid: like local_pack, each ad is its own flat top-level item with its
  // own rank_group / rank_absolute. A title is enough identity when the ad
  // carries no usable link.
  if (type === "paid") {
    const rank = asNumberOrNull(rawItem.rank_group);
    const item = toFeatureItem(type, rank, rawItem, blockRankAbsolute, false);
    return item ? [item] : [];
  }

  if (type === "ai_overview") {
    const out: SerpFeatureItem[] = [];
    aiOverviewCitations(rawItem).forEach(({ entry, passage }, index) => {
      const item = toFeatureItem(type, index + 1, entry, blockRankAbsolute);
      if (item) out.push(passage ? { ...item, passage } : item);
    });
    return out;
  }

  // local_pack: each business is its own flat item with type "local_pack"
  // and its own rank_group — there is no wrapper block to look inside, so
  // rawItem IS the business, same as knowledge_graph above but with a real
  // per-item rank instead of a hardcoded 1.
  if (type === "local_pack") {
    const rank = asNumberOrNull(rawItem.rank_group);
    const item = toFeatureItem(type, rank, rawItem, blockRankAbsolute, false);
    return item ? [item] : [];
  }

  // compare_sites: entries have no rank fields, so the spot is the array
  // position, counted over dropped elements too. An entry may have no usable
  // link at all (a business without a website), so a title is enough.
  if (type === "compare_sites") {
    if (!Array.isArray(rawItem.items)) return [];
    const out: SerpFeatureItem[] = [];
    rawItem.items.forEach((entry, index) => {
      if (!isRecord(entry)) return;
      const title = asString(entry.title);
      if (!title) return;
      out.push({
        type,
        rank: index + 1,
        domain: compareSitesDomain(entry),
        url: asString(entry.url) || null,
        title,
        blockRankAbsolute,
        rating: null,
        phone: null,
        cid: null,
        source: asString(entry.source) || null,
      });
    });
    return out;
  }

  // images, video, shopping, top_stories: nested `items` array, no
  // individual rank field — position within the block is the ordinal.
  if (!Array.isArray(rawItem.items)) return [];
  const out: SerpFeatureItem[] = [];
  rawItem.items.forEach((entry, index) => {
    if (!isRecord(entry)) return;
    const item = toFeatureItem(type, index + 1, entry, blockRankAbsolute);
    if (item) out.push(item);
  });
  return out;
}

/** Extract the single task object from a postback body (or accept a task). */
function firstTask(payload: unknown): Record<string, unknown> | null {
  if (!isRecord(payload)) return null;
  if (Array.isArray(payload.tasks) && payload.tasks.length > 0) {
    const task = payload.tasks[0];
    return isRecord(task) ? task : null;
  }
  // already a task-shaped object
  if ("result" in payload || "tag" in payload) return payload;
  return null;
}

function resultRows(task: Record<string, unknown> | null): unknown[] {
  if (!task || !Array.isArray(task.result)) return [];
  return task.result;
}

/**
 * The technical unit echoed in the task's `data` block — DataForSEO returns the
 * request params we posted (keyword, location, language, device). Normalized so
 * it matches the unique `serp_keywords` index even for a legacy task that stored
 * a raw keyword. Null unless keyword + location + language are all present.
 */
function taskUnitKey(
  task: Record<string, unknown> | null,
): SerpKeywordUnit | null {
  const data = isRecord(task?.data) ? task.data : null;
  if (!data) return null;
  const keyword = asString(data.keyword);
  const locationCode = asNumberOrNull(data.location_code);
  const languageCode = asString(data.language_code);
  if (!keyword || locationCode === null || !languageCode) return null;
  return {
    normalizedKeyword: normalizeSerpKeyword(keyword),
    locationCode,
    languageCode,
    device: isSerpKeywordDevice(data.device) ? data.device : "desktop",
  };
}

/**
 * The crawl day (YYYY-MM-DD) from the first result row's `datetime`
 * ("2026-07-23 12:34:56 +00:00"). Null when no row carries a parseable date —
 * so a late/recovered task lands on the day it was actually measured, not the
 * day it was imported.
 */
function taskMeasuredDate(task: Record<string, unknown> | null): string | null {
  for (const row of resultRows(task)) {
    if (!isRecord(row)) continue;
    const datetime = asString(row.datetime);
    const match = /^(\d{4}-\d{2}-\d{2})/.exec(datetime);
    if (match) return match[1]!;
  }
  return null;
}

/**
 * The tag a task carries, read from the task itself or from the request echoed
 * in its `data` block. Empty when neither has one.
 */
export function taskEchoedTag(payload: unknown): string {
  const task = firstTask(payload);
  const data = isRecord(task?.data) ? task.data : null;
  return asString(task?.tag) || asString(data?.tag);
}

/** The depth we posted, echoed in the task's `data` block; null if absent. */
function taskDepthRequested(
  task: Record<string, unknown> | null,
): number | null {
  const data = isRecord(task?.data) ? task.data : null;
  const depth = asNumberOrNull(data?.depth);
  return depth !== null && depth >= 1 ? Math.floor(depth) : null;
}

/**
 * Parse a SERP postback into normalized organic rankings + present features.
 * Pure — unit-tested against fixtures.
 */
function parseSitelinks(value: unknown): SerpSitelink[] {
  if (!Array.isArray(value)) return [];
  const out: SerpSitelink[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    const url = asString(entry.url);
    if (!url) continue;
    out.push({ title: asString(entry.title), url });
  }
  return out;
}

export function parseSerpPayload(payload: unknown): SerpResult {
  const task = firstTask(payload);
  const tag = taskEchoedTag(payload);
  const providerTaskId = asString(task?.id) || null;

  const items: SerpResultItem[] = [];
  const features = new Set<SerpFeatureFlag>();
  const featureItems: SerpFeatureItem[] = [];
  const aiSections: SerpAiOverviewSection[] = [];
  let seResultsCount: number | null = null;
  let checkUrl: string | null = null;
  const itemTypes = new Set<string>();
  let spellCorrection: string | null = null;
  let refinementChips: string[] = [];
  let restoredFromWeb = false;

  for (const row of resultRows(task)) {
    if (!isRecord(row)) continue;

    // SERP-level fields — read once per result row, first non-empty wins
    // (a task normally has exactly one result row).
    if (seResultsCount === null) {
      seResultsCount = asNumberOrNull(row.se_results_count);
    }
    if (checkUrl === null) {
      checkUrl = asString(row.check_url) || null;
    }
    for (const t of asStringArray(row.item_types)) itemTypes.add(t);
    if (asStringArray(row.checks).includes(FROM_WEB_CHECK)) {
      restoredFromWeb = true;
    }
    if (spellCorrection === null && isRecord(row.spell)) {
      spellCorrection = asString(row.spell.keyword) || null;
    }
    if (refinementChips.length === 0 && Array.isArray(row.refinement_chips)) {
      refinementChips = row.refinement_chips
        .map((c) => (isRecord(c) ? asString(c.title) : asString(c)))
        .filter((t) => t.length > 0);
    }

    if (!Array.isArray(row.items)) continue;
    for (const rawItem of row.items) {
      if (!isRecord(rawItem)) continue;
      const type = asString(rawItem.type);

      if (asStringArray(rawItem.checks).includes(FROM_WEB_CHECK)) {
        restoredFromWeb = true;
      }

      const feature = FEATURE_TYPE_MAP[type];
      if (feature === "ai_overview") {
        aiSections.push(...aiOverviewSections(rawItem));
      }
      if (feature) {
        features.add(feature);
        if (FEATURE_ITEM_BLOCK_TYPES.has(feature)) {
          featureItems.push(...parseFeatureItems(feature, rawItem));
        }
      }

      if (type !== "organic") continue;
      const rank = asNumberOrNull(rawItem.rank_group);
      const url = asString(rawItem.url);
      if (rank === null || !url) continue;
      const links = parseSitelinks(rawItem.links);
      if (links.length > 0) features.add("sitelinks");
      items.push({
        rank,
        url,
        domain: asString(rawItem.domain),
        title: asString(rawItem.title),
        description: asString(rawItem.description) || null,
        breadcrumb: asString(rawItem.breadcrumb) || null,
        rankAbsolute: asNumberOrNull(rawItem.rank_absolute),
        isFeaturedSnippet:
          Boolean(rawItem.is_featured_snippet) ||
          asStringArray(rawItem.checks).includes("is_featured_snippet"),
        highlighted: asStringArray(rawItem.highlighted),
        links,
      });
    }
  }

  items.sort((a, b) => a.rank - b.rank);

  return {
    tag,
    items,
    features: [...features].sort(),
    featureItems,
    aiOverviewSections: aiSections,
    resultCount: items.length,
    seResultsCount,
    checkUrl,
    itemTypes: [...itemTypes].sort(),
    spellCorrection,
    refinementChips,
    providerTaskId,
    cost: asNumberOrNull(task?.cost),
    unitKey: taskUnitKey(task),
    measuredDate: taskMeasuredDate(task),
    depthRequested: taskDepthRequested(task),
    restoredFromWeb,
  };
}

/**
 * DataForSEO's own per-task status, read off a task_get (or postback) payload
 * — distinct from the HTTP status, which is 200 even for an in-queue or
 * errored task. `statusCode` is `null` when the payload doesn't carry one
 * (unexpected shape); callers should treat that as "proceed as before"
 * rather than as a failure.
 */
export function getTaskStatus(payload: unknown): {
  statusCode: number | null;
  statusMessage: string;
} {
  const task = firstTask(payload);
  return {
    statusCode: asNumberOrNull(task?.status_code),
    statusMessage: asString(task?.status_message),
  };
}

/**
 * A domain as both sides of own-domain matching spell it: punycode (what
 * `new URL().hostname` gives the project side), lower case, without `www.`.
 */
export function comparableDomain(domain: string): string {
  return (domainToASCII(domain) || domain.toLowerCase()).replace(/^www\./, "");
}

/** Best-ranking organic item of a domain within a parsed SERP; null if not present. */
export function ownItemForDomain(
  items: readonly SerpResultItem[],
  domain: string,
): SerpResultItem | null {
  const needle = comparableDomain(domain);
  let best: SerpResultItem | null = null;
  for (const item of items) {
    const itemDomain = comparableDomain(item.domain);
    if (itemDomain === needle || itemDomain.endsWith(`.${needle}`)) {
      if (best === null || item.rank < best.rank) best = item;
    }
  }
  return best;
}

/** Best organic rank of a domain within a parsed SERP; null if not present. */
export function ownRankForDomain(
  items: readonly SerpResultItem[],
  domain: string,
): number | null {
  return ownItemForDomain(items, domain)?.rank ?? null;
}

// Google's own click-tracking wrapper: absolute (google.com, google.de,
// google.co.uk, optional www.) or relative. A third-party /goto?url= is not it.
const GOTO_URL_RE =
  /^(?:https?:\/\/(?:www\.)?google\.[a-z]{2,3}(?:\.[a-z]{2})?)?\/goto\?url=/i;

export function isGotoUrl(value: string): boolean {
  return GOTO_URL_RE.test(value);
}

// `goto_url` is where applyGotoResolutions keeps the original; skipping it
// keeps a resolved payload from reading as unresolved when it is re-imported.
const GOTO_KEEP_KEY = "goto_url";

/** Every distinct goto URL anywhere in the payload, under any key. */
export function collectGotoUrls(payload: unknown): string[] {
  const found = new Set<string>();
  const walk = (value: unknown): void => {
    if (typeof value === "string") {
      if (isGotoUrl(value)) found.add(value);
    } else if (Array.isArray(value)) {
      value.forEach(walk);
    } else if (isRecord(value)) {
      for (const [key, child] of Object.entries(value)) {
        if (key !== GOTO_KEEP_KEY) walk(child);
      }
    }
  };
  walk(payload);
  return [...found];
}

export function hasGotoUrls(payload: unknown): boolean {
  return collectGotoUrls(payload).length > 0;
}

/**
 * Swap resolved goto URLs for their direct URL on a clone of the payload. A
 * replaced `url` keeps the original in a sibling `goto_url` and drags a
 * sibling `domain` along (DataForSEO reports `google.com` for these items,
 * which is what hid own rankings). Goto URLs without a resolution stay as
 * they are and are counted.
 */
export function applyGotoResolutions(
  payload: unknown,
  resolved: ReadonlyMap<string, string>,
): { payload: unknown; unresolved: number } {
  const clone = structuredClone(payload);
  const missing = new Set<string>();
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(walk);
      return;
    }
    if (!isRecord(value)) return;
    for (const [key, child] of Object.entries(value)) {
      if (key === GOTO_KEEP_KEY) continue;
      if (typeof child !== "string" || !isGotoUrl(child)) {
        walk(child);
        continue;
      }
      const direct = resolved.get(child);
      if (!direct) {
        missing.add(child);
        continue;
      }
      value[key] = direct;
      if (key !== "url") continue;
      value[GOTO_KEEP_KEY] = child;
      if ("domain" in value) {
        try {
          value.domain = new URL(direct).hostname;
        } catch {
          // keep the old domain when the resolved url does not parse
        }
      }
    }
  };
  walk(clone);
  return { payload: clone, unresolved: missing.size };
}

/**
 * Parse a Keywords Data (Google Ads) search-volume postback into normalized
 * rows. Pure — unit-tested.
 */
export function parseVolumePayload(payload: unknown): VolumeResult[] {
  const task = firstTask(payload);
  const data = isRecord(task?.data)
    ? (task!.data as Record<string, unknown>)
    : null;
  const locationCode = asNumberOrNull(data?.location_code);
  const languageCode = data?.language_code
    ? asString(data.language_code)
    : null;
  const results: VolumeResult[] = [];

  for (const row of resultRows(task)) {
    if (!isRecord(row)) continue;
    const keyword = asString(row.keyword);
    if (!keyword) continue;

    const monthly: VolumeResult["monthlySearches"] = [];
    if (Array.isArray(row.monthly_searches)) {
      for (const m of row.monthly_searches) {
        if (!isRecord(m)) continue;
        const year = asNumberOrNull(m.year);
        const month = asNumberOrNull(m.month);
        const searchVolume = asNumberOrNull(m.search_volume);
        if (year !== null && month !== null) {
          monthly.push({ year, month, searchVolume: searchVolume ?? 0 });
        }
      }
    }

    results.push({
      keyword,
      locationCode,
      languageCode,
      searchVolume: asNumberOrNull(row.search_volume),
      cpc: asNumberOrNull(row.cpc),
      competitionIndex: asNumberOrNull(row.competition_index),
      competition: asString(row.competition) || null,
      lowTopOfPageBid: asNumberOrNull(row.low_top_of_page_bid),
      highTopOfPageBid: asNumberOrNull(row.high_top_of_page_bid),
      monthlySearches: monthly,
    });
  }

  return results;
}

export type VolumeTaskRequest = {
  keywords: string[];
  locationCode: number | null;
  languageCode: string | null;
};

/**
 * The submitted keywords and market echoed back in a volume task's `data`
 * block, normalized with `normalizeSerpKeyword` and deduplicated. Used by
 * `importVolumeResult` to record monthly `searchVolume: null` sentinels for
 * keywords Google Ads omitted from `task.result`.
 */
export function parseVolumeTaskRequest(payload: unknown): VolumeTaskRequest {
  const task = firstTask(payload);
  const data = isRecord(task?.data) ? task.data : null;
  const locationCode = asNumberOrNull(data?.location_code);
  const languageCode = data?.language_code
    ? asString(data.language_code) || null
    : null;
  const seen = new Set<string>();
  const keywords: string[] = [];
  if (Array.isArray(data?.keywords)) {
    for (const entry of data.keywords) {
      const normalized = normalizeSerpKeyword(asString(entry));
      if (!normalized || seen.has(normalized)) continue;
      seen.add(normalized);
      keywords.push(normalized);
    }
  }
  return { keywords, locationCode, languageCode };
}

/**
 * Distinguish a Keywords-Data (search volume) postback from a SERP postback.
 * Checks the echoed `task.data` metadata first so empty-result `20000` and
 * `40102` (No Search Results) volume postbacks still route to
 * `importVolumeResult`, then falls back to inspecting result row shapes.
 */
export function isVolumePostback(payload: unknown): boolean {
  const task = firstTask(payload);
  const data = isRecord(task?.data) ? task.data : null;
  if (
    data &&
    (asString(data.api) === "keywords_data" ||
      asString(data.function) === "search_volume")
  ) {
    return true;
  }
  for (const row of resultRows(task)) {
    if (!isRecord(row)) continue;
    if (Array.isArray(row.items)) return false;
    if ("search_volume" in row || Array.isArray(row.monthly_searches)) {
      return true;
    }
  }
  return false;
}

/**
 * Parse a `GET /v3/keywords_data/google_ads/status` response. Pure — unit-tested.
 * Throws if DataForSEO returned a non-20000 task status code so callers do not
 * mistake an upstream error for "no update yet".
 */
export function parseVolumeStatus(payload: unknown): VolumeDatasetStatus {
  const task = firstTask(payload);
  const statusCode = asNumberOrNull(task?.status_code);
  if (statusCode !== null && statusCode !== 20000) {
    throw new Error(
      `DataForSEO ${VOLUME_STATUS_PATH} task failed: ${statusCode} ${asString(task?.status_message)}`,
    );
  }
  const rows = resultRows(task);
  const row =
    rows.length > 0 && isRecord(rows[0])
      ? rows[0]
      : isRecord(task?.result)
        ? (task.result as Record<string, unknown>)
        : null;
  const rawDateUpdate = asString(row?.date_update).trim();
  const dateUpdate = /^\d{4}-\d{2}-\d{2}$/.test(rawDateUpdate)
    ? rawDateUpdate
    : null;
  return {
    actualData: row?.actual_data === true,
    dateUpdate,
    lastYear: asNumberOrNull(row?.last_year_in_monthly_searches),
    lastMonth: asNumberOrNull(row?.last_month_in_monthly_searches),
  };
}

/**
 * Parse a tasks_ready response (SERP or volume — same shape) into the ready
 * task ids + tags. Entries with an empty/missing id are dropped; a task
 * genuinely has no id to retrieve by, so there's nothing to do with it.
 */
export function parseReadyTasks(
  payload: unknown,
): { id: string; tag: string }[] {
  const task = firstTask(payload);
  const out: { id: string; tag: string }[] = [];
  for (const row of resultRows(task)) {
    if (!isRecord(row)) continue;
    const id = asString(row.id);
    if (!id) continue;
    out.push({ id, tag: asString(row.tag) });
  }
  return out;
}

type DataForSeoConfig = {
  login: string;
  password: string;
  baseUrl: string;
  postbackUrl: string | null;
};

/**
 * Postback URL derived from the app's own base URL + the required secret.
 * Without a secret the postback endpoint always 403s, so there's nothing
 * useful to derive — falls back to null (no postback_url sent, DataForSEO
 * results must be polled instead).
 */
function derivePostbackUrl(): string | null {
  const secret = process.env.DATAFORSEO_POSTBACK_SECRET;
  if (!secret) return null;

  const appUrl = process.env.BETTER_AUTH_URL ?? "http://localhost:9999";
  // A localhost postback_url is unreachable from DataForSEO's servers: the task
  // bills, the result is POSTed to nowhere, and DataForSEO drops it from
  // tasks_ready (so the reconcile sweep can't recover it either). This silently
  // burned money for days when the worker container was missing BETTER_AUTH_URL
  // — fail loud instead of posting a dead postback_url in production.
  if (
    process.env.NODE_ENV === "production" &&
    /^https?:\/\/(localhost|127\.0\.0\.1)/.test(appUrl)
  ) {
    log.error(
      { appUrl },
      "BETTER_AUTH_URL resolves to localhost in production — DataForSEO " +
        "postbacks would be delivered there and lost. Set BETTER_AUTH_URL on " +
        "the worker to the public canonical URL. Sending tasks WITHOUT a " +
        "postback_url; results will be pulled by the reconcile sweep instead.",
    );
    return null;
  }
  return `${appUrl}/api/serp/postback/${secret}`;
}

function readConfig(): DataForSeoConfig {
  return {
    ...readDataForSeoConfig(),
    postbackUrl: derivePostbackUrl(),
  };
}

/** Build the task_post body for SERP fetches (Standard queue + postback). */
export function buildSerpTaskPostBody(
  inputs: readonly SerpFetchInput[],
  postbackUrl: string | null,
): Record<string, unknown>[] {
  return inputs.map((input) => ({
    keyword: input.keyword,
    location_code: input.locationCode,
    language_code: input.languageCode,
    device: input.device,
    os: input.device === "mobile" ? "android" : "windows",
    depth: input.depth,
    tag: input.tag,
    // Google answers some automated requests with a poisoned SERP (normal-looking
    // page, other sites in the organic slots). DataForSEO checks every task
    // against Google's Web mode and swaps in the real results, marking them
    // `from_web` in `checks`. On by default from 2026-12-21; sent explicitly so
    // the behavior and the price do not depend on that default.
    resolve_poisoned_results: true,
    // Google often loads the AI overview after the page. Without this only a
    // cached one has any content; the block then arrives with no text and no
    // cited pages. Billed extra, refunded when no overview had to be loaded.
    load_async_ai_overview: input.loadAsyncAiOverview ?? true,
    ...(postbackUrl
      ? { postback_url: postbackUrl, postback_data: "advanced" }
      : {}),
  }));
}

export type PaaLiveInput = {
  keyword: string;
  locationCode: number;
  languageCode: string;
  device: SerpFetchInput["device"];
  /** Questions Google is made to open, 0-4; each click is billed. */
  clickDepth: number;
};

export function buildPaaLiveBody(
  input: PaaLiveInput,
): Record<string, unknown>[] {
  return [
    {
      keyword: input.keyword,
      location_code: input.locationCode,
      language_code: input.languageCode,
      device: input.device,
      os: input.device === "mobile" ? "android" : "windows",
      // One result page is the cheapest billing unit and already has the block.
      depth: 10,
      resolve_poisoned_results: true,
      ...(input.clickDepth > 0
        ? { people_also_ask_click_depth: input.clickDepth }
        : {}),
    },
  ];
}

export function buildVolumeTaskPostBody(
  inputs: readonly VolumeFetchInput[],
  postbackUrl: string | null,
): Record<string, unknown>[] {
  // Keywords Data supports up to 1000 keywords per task; callers batch upstream.
  const byLocationLanguage = new Map<string, VolumeFetchInput[]>();
  for (const input of inputs) {
    const key = `${input.locationCode}:${input.languageCode}`;
    const list = byLocationLanguage.get(key) ?? [];
    list.push(input);
    byLocationLanguage.set(key, list);
  }
  return [...byLocationLanguage.values()].map((group) => {
    const first = group[0]!;
    return {
      keywords: group.map((g) => g.keyword),
      location_code: first.locationCode,
      language_code: first.languageCode,
      ...(postbackUrl
        ? { postback_url: postbackUrl, postback_data: "advanced" }
        : {}),
    };
  });
}

/**
 * One entry PER SUBMITTED TASK (never filters), so callers can correlate DataForSEO's response back to the input
 * they submitted by array index — needed so serp-enqueue can log a
 * provider_task_id per dispatched unit even when some tasks in the batch
 * come back without an id. `costUsd` is the `cost` of the task_post answer,
 * null when the provider left it out.
 *
 * Exported so every feature that posts paid tasks reads the answer the same
 * way. Every task carries its own `status_code`. A task outside 2xxxx was refused
 * (40210 for an empty balance, 40501 for a bad parameter): it has no accepted
 * task id for us, whatever the envelope says, and is reported through
 * `rejectedStatusCode`. A task without a `status_code` counts as accepted.
 */
export function extractTaskPosts(payload: unknown): SerpTaskPost[] {
  const task =
    isRecord(payload) && Array.isArray(payload.tasks) ? payload : null;
  if (!task) return [];
  return (task.tasks as unknown[]).map((t) => {
    const id = isRecord(t) ? asString(t.id) : "";
    const statusCode = isRecord(t) ? asNumberOrNull(t.status_code) : null;
    if (statusCode !== null && (statusCode < 20000 || statusCode >= 30000)) {
      return {
        providerTaskId: null,
        costUsd: null,
        rejectedStatusCode: statusCode,
      };
    }
    return {
      providerTaskId: id.length > 0 ? id : null,
      costUsd: isRecord(t) ? asNumberOrNull(t.cost) : null,
    };
  });
}

export class DataForSeoSerpProvider
  implements SerpProvider, KeywordVolumeProvider
{
  private readonly config: DataForSeoConfig;

  constructor(config?: Partial<DataForSeoConfig>) {
    this.config = { ...readConfig(), ...config };
  }

  /**
   * Every request goes through the shared transport, so a missing login or
   * password raises `provider_not_configured` before anything is sent, and a
   * timeout or an HTTP error arrives as a `ProviderError`.
   */
  private async post(path: string, body: unknown): Promise<unknown> {
    try {
      return await dataForSeoRequest("POST", path, body, {}, this.config);
    } catch (error) {
      throw toProviderError(error);
    }
  }

  private async get(path: string): Promise<unknown> {
    try {
      return await dataForSeoRequest("GET", path, undefined, {}, this.config);
    } catch (error) {
      throw toProviderError(error);
    }
  }

  async enqueue(inputs: SerpFetchInput[]): Promise<SerpTaskPost[]> {
    if (inputs.length === 0) return [];
    const body = buildSerpTaskPostBody(inputs, this.config.postbackUrl);
    const payload = await this.post(SERP_TASK_POST_PATH, body);
    return extractTaskPosts(payload);
  }

  parse(payload: unknown): SerpResult {
    return parseSerpPayload(payload);
  }

  /** The accepted volume tasks. Use `enqueueVolumeDetailed` to see the refused groups. */
  async enqueueVolume(inputs: VolumeFetchInput[]): Promise<VolumeTaskPost[]> {
    return (await this.enqueueVolumeDetailed(inputs)).tasks;
  }

  /**
   * Posts the volume groups and reports both sides: the accepted tasks (to
   * record and charge) and the groups the provider refused inside an otherwise
   * fine answer, with the task's own status code. A refused group costs nothing.
   */
  async enqueueVolumeDetailed(inputs: VolumeFetchInput[]): Promise<{
    tasks: VolumeTaskPost[];
    rejected: RejectedVolumeGroup[];
  }> {
    if (inputs.length === 0) return { tasks: [], rejected: [] };
    const body = buildVolumeTaskPostBody(inputs, this.config.postbackUrl);
    const payload = await this.post(VOLUME_TASK_POST_PATH, body);
    const answers = extractTaskPosts(payload);
    // One task per location/language group, answered in request order.
    const tasks: VolumeTaskPost[] = [];
    const rejected: RejectedVolumeGroup[] = [];
    body.forEach((group, index) => {
      const answer = answers[index];
      if (answer?.rejectedStatusCode !== undefined) {
        rejected.push({
          locationCode: group.location_code as number,
          languageCode: group.language_code as string,
          keywords: group.keywords as string[],
          statusCode: answer.rejectedStatusCode,
        });
        return;
      }
      if (!answer?.providerTaskId) return;
      tasks.push({
        providerTaskId: answer.providerTaskId,
        costUsd: answer.costUsd,
        locationCode: group.location_code as number,
        languageCode: group.language_code as string,
        keywords: group.keywords as string[],
      });
    });
    return { tasks, rejected };
  }

  parseVolume(payload: unknown): VolumeResult[] {
    return parseVolumePayload(payload);
  }

  async fetchReadySerpTasks(): Promise<{ id: string; tag: string }[]> {
    const payload = await this.get(SERP_TASKS_READY_PATH);
    return parseReadyTasks(payload);
  }

  async fetchSerpTaskResult(providerTaskId: string): Promise<unknown> {
    return this.get(`${SERP_TASK_GET_PATH}/${providerTaskId}`);
  }

  /**
   * DataForSEO's free goto converter. The converter only resolves the
   * google.com host and answers other hosts such as google.de
   * with `url: null` and status 20000, so every link is sent as
   * https://google.com/goto?url=... with the query string untouched. Variants
   * of one token are sent once. Sequential batches of 100 (after dedupe); the
   * map is keyed by the exact strings the caller passed.
   */
  async resolveGotoUrls(urls: readonly string[]): Promise<Map<string, string>> {
    const callersByRequest = new Map<string, string[]>();
    for (const url of urls) {
      const request = url.replace(/^(?:https?:\/\/[^/]+)?(?=\/)/i, GOTO_HOST);
      callersByRequest.set(request, [
        ...(callersByRequest.get(request) ?? []),
        url,
      ]);
    }
    const requests = [...callersByRequest.keys()];
    const direct = new Map<string, string>();
    for (let i = 0; i < requests.length; i += GOTO_CONVERTER_BATCH) {
      const batch = requests.slice(i, i + GOTO_CONVERTER_BATCH);
      const payload = await this.post(GOTO_CONVERTER_PATH, [
        { goto_urls: batch },
      ]);
      const tasks =
        isRecord(payload) && Array.isArray(payload.tasks) ? payload.tasks : [];
      for (const task of tasks) {
        if (!isRecord(task)) continue;
        if (task.status_code !== 20000) {
          throw new Error(
            `DataForSEO ${GOTO_CONVERTER_PATH} task failed: ${String(task.status_code)} ${asString(task.status_message)}`,
          );
        }
        for (const row of Array.isArray(task.result) ? task.result : []) {
          if (!isRecord(row)) continue;
          const goto = asString(row.goto);
          const url = asString(row.url);
          if (goto && url && !isGotoUrl(url)) direct.set(goto, url);
        }
      }
    }
    const resolved = new Map<string, string>();
    for (const [request, callers] of callersByRequest) {
      const url = direct.get(request);
      if (url) for (const caller of callers) resolved.set(caller, url);
    }
    return resolved;
  }

  async fetchReadyVolumeTasks(): Promise<{ id: string; tag: string }[]> {
    const payload = await this.get(VOLUME_TASKS_READY_PATH);
    return parseReadyTasks(payload);
  }

  async fetchVolumeTaskResult(providerTaskId: string): Promise<unknown> {
    return this.get(`${VOLUME_TASK_GET_PATH}/${providerTaskId}`);
  }

  async fetchVolumeStatus(): Promise<VolumeDatasetStatus> {
    const payload = await this.get(VOLUME_STATUS_PATH);
    return parseVolumeStatus(payload);
  }
}

// ── Locations/languages reference sync (live GET endpoints, no task queue) ──

const LOCATIONS_PATH = "/v3/serp/google/locations";
const LANGUAGES_PATH = "/v3/serp/google/languages";

export type DataForSeoLocationRaw = {
  locationCode: number;
  locationName: string;
  locationCodeParent: number | null;
  countryIsoCode: string;
  locationType: string;
};

export type DataForSeoLanguageRaw = {
  languageCode: string;
  languageName: string;
};

async function getJson(path: string): Promise<unknown> {
  try {
    return await dataForSeoRequest("GET", path);
  } catch (error) {
    throw toProviderError(error);
  }
}

/** DataForSEO wraps every response in { tasks: [{ result: [...] }] }. */
function extractResultRows(payload: unknown): Record<string, unknown>[] {
  if (!isRecord(payload)) return [];
  const tasks = Array.isArray(payload.tasks) ? payload.tasks : [];
  const rows: Record<string, unknown>[] = [];
  for (const task of tasks) {
    if (!isRecord(task)) continue;
    const result = Array.isArray(task.result) ? task.result : [];
    for (const item of result) {
      if (isRecord(item)) rows.push(item);
    }
  }
  return rows;
}

/** Fetch DataForSEO's full location list (countries, regions, cities). */
export async function fetchDataForSeoLocations(): Promise<
  DataForSeoLocationRaw[]
> {
  const payload = await getJson(LOCATIONS_PATH);
  return extractResultRows(payload)
    .map((row) => ({
      locationCode: asNumberOrNull(row.location_code) ?? 0,
      locationName: asString(row.location_name),
      locationCodeParent: asNumberOrNull(row.location_code_parent),
      countryIsoCode: asString(row.country_iso_code).toUpperCase(),
      locationType: asString(row.location_type),
    }))
    .filter((row) => row.locationCode > 0 && row.locationName.length > 0);
}

/** Fetch DataForSEO's supported language list. */
export async function fetchDataForSeoLanguages(): Promise<
  DataForSeoLanguageRaw[]
> {
  const payload = await getJson(LANGUAGES_PATH);
  return extractResultRows(payload)
    .map((row) => ({
      languageCode: asString(row.language_code),
      languageName: asString(row.language_name),
    }))
    .filter(
      (row) => row.languageCode.length > 0 && row.languageName.length > 0,
    );
}

const LABS_LOCATIONS_PATH = "/v3/dataforseo_labs/locations_and_languages";

export type DataForSeoLabsCoverageRaw = {
  locationCode: number;
  languageCodes: string[];
};

/**
 * The countries and languages the provider's research data (Labs) covers. A
 * free reference call. One entry per location with at least one language.
 */
export async function fetchDataForSeoLabsCoverage(): Promise<
  DataForSeoLabsCoverageRaw[]
> {
  const payload = await getJson(LABS_LOCATIONS_PATH);
  return extractResultRows(payload)
    .map((row) => ({
      locationCode: asNumberOrNull(row.location_code) ?? 0,
      languageCodes: (Array.isArray(row.available_languages)
        ? row.available_languages
        : []
      )
        .map((language) =>
          isRecord(language) ? asString(language.language_code) : "",
        )
        .filter((code) => code.length > 0),
    }))
    .filter((row) => row.locationCode > 0 && row.languageCodes.length > 0);
}
