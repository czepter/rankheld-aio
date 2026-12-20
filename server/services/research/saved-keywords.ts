import * as dataforseoLocationRepo from "#server/repositories/dataforseo-location.repo";
import * as keywordTagRepo from "#server/repositories/keyword-tag.repo";
import * as researchSearchRepo from "#server/repositories/research-search.repo";
import * as savedKeywordRepo from "#server/repositories/saved-keyword.repo";
import type { ProjectRow } from "#server/repositories/project.repo";
import { inTransaction } from "#server/repositories/transaction.repo";
import type { Actor } from "#server/services/context";
import { isSystemContext } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import { getInstanceSetting } from "#server/services/settings/instance-settings";
import type {
  BulkResult,
  SaveKeywordsResult,
  SavedKeywordDto,
  SavedKeywordList,
  SavedKeywordListQuery,
  SavedKeywordSortKey,
  SavedKeywordSource,
  TagInput,
} from "~~/shared/types/saved-keywords";
import { isSearchIntent } from "~~/shared/utils/search-intent";
import {
  DEFAULT_SAVED_KEYWORD_PAGE_SIZE,
  hasUnsafeText,
  isValidId,
  MAX_EXPORT_ROWS,
  MAX_SAVED_KEYWORD_LENGTH,
  MAX_SAVED_KEYWORDS_PER_REQUEST,
  MAX_TAGS_PER_KEYWORD,
} from "~~/shared/utils/saved-keywords";
import { normalizeSerpKeyword } from "~~/shared/utils/serp-keyword-normalize";

import { peekDomainKeywords, type DomainKeywordsInput } from "./domain";
import { peekGapKeywords } from "./keyword-gap";
import {
  keepResearchMetrics,
  keepTableMetrics,
  type TableMetrics,
} from "./keyword-metrics";
import { ensureTags } from "./keyword-tags";

const LANGUAGE_CODE = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/;

/** The most saved keywords a project may keep: the instance setting. */
export async function getSavedKeywordLimit(): Promise<number> {
  return getInstanceSetting("research.maxSavedKeywordsPerProject");
}

function overLimitError(remaining: number, limit: number): ServiceError {
  return new ServiceError(
    422,
    `The saved list holds at most ${limit} keywords; ${remaining} more fit`,
    { code: "over_limit", remaining, limit },
  );
}

function actorUserId(actor: Actor): string | null {
  return isSystemContext(actor) ? null : actor;
}

// ---------------------------------------------------------------------------
// Markets
// ---------------------------------------------------------------------------

export type Market = { locationCode: number; languageCode: string };

/**
 * Checks that every market is a location the provider list knows and a
 * well-formed language. The language keeps its case (`zh-TW`).
 */
export async function assertMarkets(markets: readonly Market[]): Promise<void> {
  for (const market of markets) {
    if (!isValidId(market.locationCode)) {
      throw new ServiceError(400, "Invalid location", {
        code: "unknown_location",
      });
    }
    if (!LANGUAGE_CODE.test(market.languageCode)) {
      throw new ServiceError(400, "Invalid language", {
        code: "invalid_language",
      });
    }
  }
  const codes = [...new Set(markets.map((market) => market.locationCode))];
  const known = new Set(
    (await dataforseoLocationRepo.listByCodes(codes)).map(
      (row) => row.locationCode,
    ),
  );
  if (codes.some((code) => !known.has(code))) {
    throw new ServiceError(400, "Unknown location", {
      code: "unknown_location",
    });
  }
}

// ---------------------------------------------------------------------------
// Save
// ---------------------------------------------------------------------------

export type CandidateKeyword = Market & { keyword: string };

export type PreparedKeyword = Market & {
  keyword: string;
  normalizedKeyword: string;
};

/**
 * What a source of keywords hands the save service. The save rules (limit,
 * merge, tags) are the same for every source; a source brings its keywords and,
 * where it has them, a step that stores their metrics after the rows are
 * written, inside the same transaction.
 */
export type SaveCandidates = {
  source: SavedKeywordSource;
  keywords: CandidateKeyword[];
  /** Stores the metrics; returns how many keywords were saved without any. */
  storeMetrics?: (saved: { normalizedKeywords: string[] }) => Promise<{
    withoutMetrics: number;
  }>;
};

/**
 * Where saved keywords come from. Each `from.kind` resolves its request to
 * `SaveCandidates` and the rest is shared.
 */
export type SaveFrom =
  | { kind: "research"; searchCuid: string; seed: string }
  /** The loaded pages of a domain research keyword table, as its export names them. */
  | ({ kind: "domain"; pages: number[] } & Omit<DomainKeywordsInput, "page">)
  /** A stored keyword gap comparison. */
  | { kind: "competitor"; searchCuid: string };

/**
 * The candidates of a ranked keyword table: the picked keywords in the market of
 * the table, with what the cached rows showed of them.
 */
function tableCandidates(
  project: ProjectRow,
  source: SavedKeywordSource,
  table: {
    market: Market & { nationalLocationCode: number };
    rows: (TableMetrics & { keyword: string })[];
  },
  keywords: string[],
): SaveCandidates {
  const { locationCode, languageCode, nationalLocationCode } = table.market;
  // A keyword on two pages or blocks takes the figures measured last: the map
  // keeps what was set last.
  const shown = new Map(
    [...table.rows]
      .sort((a, b) => a.fetchedAt.getTime() - b.fetchedAt.getTime())
      .map((row) => [normalizeSerpKeyword(row.keyword), row]),
  );
  return {
    source,
    keywords: keywords.map((keyword) => ({
      keyword,
      locationCode,
      languageCode,
    })),
    storeMetrics: async ({ normalizedKeywords }) =>
      keepTableMetrics(
        project.id,
        { locationCode, languageCode, nationalLocationCode },
        shown,
        normalizedKeywords,
      ),
  };
}

type SaveResolvers = {
  [K in SaveFrom["kind"]]: (
    actor: Actor,
    project: ProjectRow,
    from: Extract<SaveFrom, { kind: K }>,
    keywords: string[],
  ) => Promise<SaveCandidates>;
};

const SAVE_RESOLVERS: SaveResolvers = {
  /**
   * A keyword of a research result is saved in the market it was researched
   * in. Its metrics come from the stored answer (never a paid call, never the
   * browser's numbers) with the date they were measured; a result that is gone
   * saves the keywords without them.
   */
  research: async (actor, project, from, keywords) => {
    const search = await researchSearchRepo.findByCuid(
      project.id,
      from.searchCuid,
    );
    if (!search) throw new ServiceError(404, "Search not found");
    const params = search.params as {
      locationCode: number;
      languageCode: string;
    };
    const market = {
      locationCode: params.locationCode,
      languageCode: params.languageCode,
    };
    return {
      source: "research",
      keywords: keywords.map((keyword) => ({ keyword, ...market })),
      storeMetrics: async ({ normalizedKeywords }) => {
        const kept = await keepResearchMetrics(actor, project.cuid, {
          searchCuid: from.searchCuid,
          seed: from.seed,
          keywords: normalizedKeywords,
        });
        return { withoutMetrics: kept.withoutMetrics };
      },
    };
  },
  domain: async (actor, project, { kind: _kind, pages, ...input }, keywords) =>
    tableCandidates(
      project,
      "domain",
      await peekDomainKeywords(actor, project, input, pages),
      keywords,
    ),
  competitor: async (actor, project, from, keywords) =>
    tableCandidates(
      project,
      "competitor",
      await peekGapKeywords(actor, project, from.searchCuid),
      keywords,
    ),
};

export type SaveKeywordsInput =
  | { from: SaveFrom; keywords: string[]; tags?: TagInput[] }
  | { items: CandidateKeyword[]; tags?: TagInput[] };

function prepare(candidates: CandidateKeyword[]): PreparedKeyword[] {
  const seen = new Set<string>();
  const prepared: PreparedKeyword[] = [];
  for (const candidate of candidates) {
    const keyword = candidate.keyword.trim();
    const normalizedKeyword = normalizeSerpKeyword(keyword);
    if (
      normalizedKeyword === "" ||
      keyword.length > MAX_SAVED_KEYWORD_LENGTH ||
      hasUnsafeText(keyword)
    ) {
      throw new ServiceError(
        400,
        `A keyword has 1 to ${MAX_SAVED_KEYWORD_LENGTH} characters, without control characters`,
        { code: "invalid_keyword" },
      );
    }
    const key = savedKeywordRepo.marketKeyString({
      normalizedKeyword,
      locationCode: candidate.locationCode,
      languageCode: candidate.languageCode,
    });
    if (seen.has(key)) continue;
    seen.add(key);
    prepared.push({
      keyword,
      normalizedKeyword,
      locationCode: candidate.locationCode,
      languageCode: candidate.languageCode,
    });
  }
  return prepared;
}

/**
 * Saves keywords. An existing row (same project, normalised keyword and
 * market) is updated, never duplicated: `updated_at` is set and the tags are
 * merged. The limit holds for every path: a request that does not fit is a 422
 * `over_limit` with the remaining capacity, and nothing is saved.
 */
export async function saveKeywords(
  actor: Actor,
  projectCuid: string,
  input: SaveKeywordsInput,
): Promise<SaveKeywordsResult> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.write",
  );
  const requested =
    "from" in input ? input.keywords.length : input.items.length;
  if (requested === 0) return { created: 0, updated: 0, withoutMetrics: 0 };
  if (requested > MAX_SAVED_KEYWORDS_PER_REQUEST) {
    throw new ServiceError(
      400,
      `At most ${MAX_SAVED_KEYWORDS_PER_REQUEST} keywords per request`,
      { code: "too_many_keywords" },
    );
  }

  let candidates: SaveCandidates;
  if ("from" in input) {
    // Each resolver takes its own `from`; the key and the value belong together.
    const resolve = SAVE_RESOLVERS[input.from.kind] as (
      actor: Actor,
      project: ProjectRow,
      from: SaveFrom,
      keywords: string[],
    ) => Promise<SaveCandidates>;
    candidates = await resolve(actor, project, input.from, input.keywords);
  } else {
    candidates = { source: "manual", keywords: input.items };
  }

  const prepared = prepare(candidates.keywords);
  await assertMarkets(prepared);
  const { tagLinksSkipped: _skipped, ...result } = await persist(
    actor,
    project,
    candidates,
    prepared,
    input.tags ?? [],
  );
  return result;
}

type PersistOptions = {
  /** Existing saved keywords that only receive the tags (no row is rewritten). */
  existingIds?: number[];
  /**
   * An import leaves the tag off a keyword that is at the per-keyword tag cap
   * and counts it, where a save refuses the whole request.
   */
  lenientTags?: boolean;
};

type Persisted = SaveKeywordsResult & { tagLinksSkipped: number };

async function persist(
  actor: Actor,
  project: ProjectRow,
  candidates: SaveCandidates,
  prepared: PreparedKeyword[],
  tagInputs: readonly TagInput[],
  options: PersistOptions = {},
): Promise<Persisted> {
  const limit = await getSavedKeywordLimit();
  return inTransaction(async () => {
    await savedKeywordRepo.lockProject(project.id);
    const [count, existing] = await Promise.all([
      savedKeywordRepo.countByProject(project.id),
      savedKeywordRepo.findExisting(project.id, prepared),
    ]);
    const newCount = prepared.filter(
      (row) => !existing.has(savedKeywordRepo.marketKeyString(row)),
    ).length;
    const remaining = Math.max(0, limit - count);
    if (newCount > remaining) throw overLimitError(remaining, limit);

    const tags = await ensureTags(project.id, tagInputs);
    const written =
      prepared.length === 0
        ? []
        : await savedKeywordRepo.upsertMany(
            prepared.map((row) => ({
              projectId: project.id,
              keyword: row.keyword,
              normalizedKeyword: row.normalizedKeyword,
              locationCode: row.locationCode,
              languageCode: row.languageCode,
              source: candidates.source,
              createdByUserId: actorUserId(actor),
            })),
          );
    // Ids that vanished since the caller read them (deleted meanwhile) drop out.
    const extraIds = await savedKeywordRepo.idsInProject(
      project.id,
      options.existingIds ?? [],
    );
    const ids = [...written.map((row) => row.id), ...extraIds];
    const tagLinksSkipped = await linkTags(
      ids,
      tags.map((tag) => tag.id),
      options.lenientTags === true,
    );

    const metrics = candidates.storeMetrics
      ? await candidates.storeMetrics({
          normalizedKeywords: prepared.map((row) => row.normalizedKeyword),
        })
      : { withoutMetrics: prepared.length };
    const created = written.filter((row) => row.inserted).length;
    return {
      created,
      updated: written.length - created,
      withoutMetrics: metrics.withoutMetrics,
      tagLinksSkipped,
    };
  });
}

/**
 * Adds tags to keywords. Above the per-keyword cap the whole request is refused
 * (a save), or, when `lenient`, the keywords at the cap are left out and
 * counted (an import). Returns how many keywords were left out.
 */
async function linkTags(
  savedKeywordIds: number[],
  tagIds: number[],
  lenient = false,
): Promise<number> {
  if (tagIds.length === 0 || savedKeywordIds.length === 0) return 0;
  if (tagIds.length > MAX_TAGS_PER_KEYWORD) throw tooManyTags();
  const over = await savedKeywordRepo.keywordsOverTagCap(
    savedKeywordIds,
    tagIds,
    MAX_TAGS_PER_KEYWORD,
  );
  if (over.length > 0 && !lenient) throw tooManyTags(over.length);
  const skip = new Set(over);
  await savedKeywordRepo.addTagLinks(
    savedKeywordIds.filter((id) => !skip.has(id)),
    tagIds,
  );
  return over.length;
}

function tooManyTags(keywords?: number): ServiceError {
  return new ServiceError(
    422,
    `A keyword carries at most ${MAX_TAGS_PER_KEYWORD} tags`,
    { code: "too_many_tags", ...(keywords ? { keywords } : {}) },
  );
}

/**
 * Writes the new rows of an import and gives the tag to them and to the
 * existing keywords of the import (`existingIds`, whose rows stay untouched).
 * Shares the save rules (limit, tag cap) except that a keyword at 20 tags
 * does not stop the import: it is counted in `tagLinksSkipped`.
 */
export async function persistImport(
  actor: Actor,
  project: ProjectRow,
  rows: PreparedKeyword[],
  existingIds: number[],
  tagInputs: readonly TagInput[],
): Promise<Persisted> {
  return persist(
    actor,
    project,
    { source: "import", keywords: rows },
    rows,
    tagInputs,
    {
      existingIds,
      lenientTags: true,
    },
  );
}

// ---------------------------------------------------------------------------
// List
// ---------------------------------------------------------------------------

const DEFAULT_DIRECTION: Record<SavedKeywordSortKey, "asc" | "desc"> = {
  created: "desc",
  updated: "desc",
  keyword: "asc",
  volume: "desc",
  cpc: "desc",
  competition: "desc",
  difficulty: "desc",
};

async function toDtos(
  rows: savedKeywordRepo.SavedKeywordListRow[],
): Promise<SavedKeywordDto[]> {
  const links = await savedKeywordRepo.listTagLinks(rows.map((row) => row.id));
  const tagsByKeyword = new Map<number, SavedKeywordDto["tags"]>();
  for (const link of links) {
    const list = tagsByKeyword.get(link.savedKeywordId) ?? [];
    list.push({ id: link.tagId, name: link.name, color: link.color });
    tagsByKeyword.set(link.savedKeywordId, list);
  }
  return rows.map((row) => ({
    id: row.id,
    keyword: row.keyword,
    locationCode: row.locationCode,
    languageCode: row.languageCode,
    source: row.source as SavedKeywordSource,
    volume: row.volume,
    cpc: row.cpc,
    competition: row.competition,
    difficulty: row.difficulty,
    intent: isSearchIntent(row.intent) ? row.intent : null,
    nationalLocationCode: row.nationalLocationCode,
    tags: tagsByKeyword.get(row.id) ?? [],
    metricsFetchedAt: row.metricsFetchedAt?.toISOString() ?? null,
    isTracked: row.isTracked,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }));
}

/**
 * The saved list, filtered, sorted and paged on the server. A fixed number of
 * queries per request: the page with its metrics, the filtered count, the
 * project's count, the limit and the tags of the page.
 */
export async function listSavedKeywords(
  actor: Actor,
  projectCuid: string,
  query: SavedKeywordListQuery = {},
): Promise<SavedKeywordList> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const sort = query.sort ?? "created";
  const dir = query.dir ?? DEFAULT_DIRECTION[sort];
  const page = query.page ?? 1;
  const pageSize = query.pageSize ?? DEFAULT_SAVED_KEYWORD_PAGE_SIZE;
  const { sort: _s, dir: _d, page: _p, pageSize: _ps, ...filter } = query;

  const [rows, total, count, untagged, locations, limit] = await Promise.all([
    savedKeywordRepo.list(
      project.id,
      filter,
      { sort, dir },
      {
        limit: pageSize,
        offset: (page - 1) * pageSize,
      },
    ),
    savedKeywordRepo.countFiltered(project.id, filter),
    savedKeywordRepo.countByProject(project.id),
    savedKeywordRepo.countUntagged(project.id),
    savedKeywordRepo.listLocationCodes(project.id),
    getSavedKeywordLimit(),
  ]);
  return {
    items: await toDtos(rows),
    total,
    page,
    pageSize,
    count,
    untagged,
    locations,
    limit,
  };
}

/**
 * Every row of the filtered list, in list order, for the export: the page's
 * filter without pagination. Reads at most 50,000 rows.
 */
export async function listAllSavedKeywords(
  actor: Actor,
  projectCuid: string,
  query: SavedKeywordListQuery = {},
): Promise<{ rows: SavedKeywordDto[]; total: number; truncated: boolean }> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const sort = query.sort ?? "created";
  const dir = query.dir ?? DEFAULT_DIRECTION[sort];
  const { sort: _s, dir: _d, page: _p, pageSize: _ps, ...filter } = query;
  const [rows, total] = await Promise.all([
    savedKeywordRepo.list(
      project.id,
      filter,
      { sort, dir },
      {
        limit: MAX_EXPORT_ROWS,
        offset: 0,
      },
    ),
    savedKeywordRepo.countFiltered(project.id, filter),
  ]);
  return { rows: await toDtos(rows), total, truncated: total > rows.length };
}

// ---------------------------------------------------------------------------
// Bulk actions
// ---------------------------------------------------------------------------

export function assertIds(ids: number[]): void {
  if (!ids.every((id) => isValidId(id))) {
    throw new ServiceError(400, "Invalid id", { code: "invalid_id" });
  }
  if (ids.length > MAX_SAVED_KEYWORDS_PER_REQUEST) {
    throw new ServiceError(
      400,
      `At most ${MAX_SAVED_KEYWORDS_PER_REQUEST} ids per request`,
      { code: "too_many_ids" },
    );
  }
}

/**
 * Adds and removes tags on up to 2,000 saved keywords, set-based. Ids of
 * another project match nothing. A missing tag in `add` is created; one in
 * `remove` that does not exist is ignored.
 */
export async function bulkTags(
  actor: Actor,
  projectCuid: string,
  input: { ids: number[]; add?: TagInput[]; remove?: TagInput[] },
): Promise<BulkResult> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.write",
  );
  assertIds(input.ids);
  for (const tag of input.remove ?? []) {
    const bad =
      typeof tag === "number"
        ? !isValidId(tag)
        : tag.length > 200 || hasUnsafeText(tag);
    if (bad)
      throw new ServiceError(400, "Invalid tag", { code: "unknown_tag" });
  }
  return inTransaction(async () => {
    // One writer at a time per project: the tag caps are read, then written.
    await savedKeywordRepo.lockProject(project.id);
    const ids = await savedKeywordRepo.idsInProject(project.id, [
      ...new Set(input.ids),
    ]);
    if (ids.length === 0) return { affected: 0 };
    const add = await ensureTags(project.id, input.add ?? []);
    const removeInputs = (input.remove ?? []).filter(
      (tag): tag is number => typeof tag === "number",
    );
    const removeNames = (input.remove ?? []).filter(
      (tag): tag is string => typeof tag === "string",
    );
    const removeById = await keywordTagRepo.findByIds(project.id, removeInputs);
    const removeByName = await keywordTagRepo.findByNormalizedNames(
      project.id,
      removeNames.map((name) => name.trim().toLowerCase()),
    );
    const removeIds = [
      ...new Set([...removeById, ...removeByName].map((tag) => tag.id)),
    ];
    await savedKeywordRepo.removeTagLinks(ids, removeIds);
    await linkTags(
      ids,
      add.map((tag) => tag.id),
    );
    return { affected: ids.length };
  });
}

/**
 * Deletes up to 2,000 saved keywords (hard delete). In the same transaction
 * the kept metrics of the deleted keywords go too, unless a tracking of the
 * project still uses the keyword and market. Trackings are not touched.
 */
export async function bulkDelete(
  actor: Actor,
  projectCuid: string,
  input: { ids: number[] },
): Promise<BulkResult> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.write",
  );
  assertIds(input.ids);
  return inTransaction(async () => {
    const deleted = await savedKeywordRepo.deleteByIds(project.id, [
      ...new Set(input.ids),
    ]);
    await savedKeywordRepo.deleteMetricsNotUsedByTrackings(project.id, deleted);
    return { affected: deleted.length };
  });
}
